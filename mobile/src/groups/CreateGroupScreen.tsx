import { useQueryClient } from "@tanstack/react-query";
import { Stack, useRouter } from "expo-router";
import { useContext, useEffect, useRef, useState, type RefObject } from "react";
import { AccessibilityInfo, Alert, Platform, type ScrollView, type Text as RNText, type TextInput as RNTextInput } from "react-native";

import {
  CREATE_DEFAULTS,
  WIZARD_STEPS,
  createGroupBody,
  stepOf,
} from "../../../next-app/lib/groupKinds";
import { pinProblem } from "../geo/pinProblem";
import m from "../../../next-app/lib/i18n/messages/groupCreate";
import { serverMessage } from "../comments/hooks";
import { conversationsKey, useApi } from "../dm/hooks";
import { myGroupsKey } from "./hooks";
import { useT } from "../i18n";
import type { Group } from "../post/types";
import { stackHref } from "../shell/routes";
import { useShell } from "../shell/Shell";
import { StackTabContext } from "../shell/WebScreen";
import { ListScreen } from "../ui/List";
import { useConfirm } from "../ui/confirm";
import { useSaveHeader } from "../ui/useSaveHeader";
import { CreateGroupForm } from "./CreateGroupForm";
import { CreateGroupWizard } from "./CreateGroupWizard";
import { clearCreatedGroupHandoff, peekCreatedGroupHandoff } from "./createdGroupHandoff";
import { StartCards, useAnswers, type StartMode } from "./createGroupParts";
import { sayOnIos } from "../ui/LiveText";

/**
 * OPRET GRUPPE (OSO-1174) — the web's `/grupper/opret` as the settings list:
 * first "Hvordan vil du starte?", then Hurtig oprettelse (CreateGroupForm,
 * **Opret** in the header) or Trin for trin (CreateGroupWizard, which creates
 * at its review step and then helps invite). Both edit one set of answers
 * (`useAnswers`), so switching loses nothing; the shared rules are
 * next-app/lib/groupKinds.ts.
 *
 * Back — the header's "‹", Android's back, the swipe — walks back through the
 * wizard's steps, and from its first to the start choice; never out of the
 * screen mid-wizard. Once the group exists there is nothing to go back to.
 *
 * The plain sub-group form (`?parent_group_id=`) stays web: nothing in the app
 * links there, and a group's admin has "Opret undergruppe" natively.
 *
 * Opened from the event form's "Ny gruppe" (OSO-1385), it goes back to the
 * form with the group instead of on to the group (createdGroupHandoff.ts).
 */
export function CreateGroupScreen() {
  // "Ryd alt": a new visit, with empty answers, at the start choice (the web's).
  const [visit, setVisit] = useState(0);
  const [handoff] = useState(() => peekCreatedGroupHandoff());
  useEffect(() => clearCreatedGroupHandoff(), []);
  return <CreateGroupFlow key={visit} handoff={handoff} onStartOver={() => setVisit((v) => v + 1)} />;
}

function CreateGroupFlow({ handoff, onStartOver }: { handoff: ((group: Group) => void) | null; onStartOver: () => void }) {
  const api = useApi();
  const { confirm } = useConfirm();
  const qc = useQueryClient();
  const router = useRouter();
  const tab = useContext(StackTabContext);
  const { dockSpace } = useShell();
  const tm = useT(m);
  const d = useAnswers();
  const names = { board: tm.subBoard, organisers: tm.subOrganisers };

  const [mode, setMode] = useState<StartMode | null>(null);
  // 1-based, as "Trin X af 10" and `stepOf`.
  const [step, setStep] = useState(1);
  const [created, setCreated] = useState<Group | null>(null);
  const [saving, setSaving] = useState(false);

  const scrollRef = useRef<ScrollView>(null);
  const headingRef = useRef<RNText>(null);
  // A field to focus once the step it is on has rendered (a name missing at Opret).
  const focusField = useRef<RefObject<RNTextInput | null> | null>(null);
  const [focusAsked, setFocusAsked] = useState(0);

  const pick = (next: StartMode) => setMode(next);

  // A new step starts at the top, a screen reader on its question — or on the field it was sent back to.
  useEffect(() => {
    if (mode !== "guided") return;
    scrollRef.current?.scrollTo({ y: 0, animated: false });
    // (Not on the web preview, which has no such event.)
    if (!focusField.current && headingRef.current && Platform.OS !== "web") {
      AccessibilityInfo.sendAccessibilityEvent(headingRef.current, "focus");
    }
  }, [mode, step]);
  useEffect(() => {
    const field = focusField.current;
    focusField.current = null;
    field?.current?.focus();
  }, [focusAsked]);

  // Opret pressed in the form without a name: its warning shows above Opret until there is one (the web's).
  const [formTried, setFormTried] = useState(false);
  const nameWarning = mode === "quick" && formTried && !d.name.trim();
  /** The name missing: said under its field, and the field focused; the wizard goes to its step. */
  const showNameMissing = () => {
    if (mode === "quick") setFormTried(true);
    d.setNameError(true);
    focusField.current = d.nameRef;
    if (mode === "guided") setStep(stepOf("name"));
    setFocusAsked((n) => n + 1);
    sayOnIos(tm.groupNameMissing);
  };

  const groupHref = (g: Group) => stackHref(tab, `/grupper/${encodeURIComponent(g.slug)}`);

  // A second tap on Opret before it has re-rendered would make a second group.
  const submitting = useRef(false);
  const submit = async () => {
    if (submitting.current) return;
    if (!d.name.trim()) return showNameMissing();
    submitting.current = true;
    const guided = mode === "guided";
    setSaving(true);
    d.setPinRefused(undefined);
    try {
      // Both ways in send every answer: one picked in the wizard is kept after a switch to Hurtig.
      const body = createGroupBody(d.fields, {
        name: d.name,
        description: d.about,
        coverImageUploadId: d.cover?.id ?? null,
        baseLocation: d.baseLocation,
        point: d.point,
        rules: d.rules,
        questions: d.questions,
        parentGroupId: null,
      });
      const made = (await api.createGroup(body)).data;
      // Mine grupper and the directory; a chat made with it is in the inbox.
      void qc.invalidateQueries({ queryKey: ["groups"] });
      if (d.fields.chat) void qc.invalidateQueries({ queryKey: conversationsKey });
      if (handoff) {
        // Back to the form that asked, with Mine grupper read again (only that
        // list: waiting on every groups query could hold the spinner), so the
        // form can name the group; the form chooses it once its list has it.
        await qc.refetchQueries({ queryKey: myGroupsKey, exact: true }, { cancelRefetch: false });
        close(() => {
          router.back();
          handoff(made);
        });
      } else if (guided) {
        // On to Inviter folk, for good: `submitting` stays set, and back now leaves.
        setCreated(made);
        setStep(stepOf("invite"));
        setSaving(false);
      } else {
        close(() => router.replace(groupHref(made) as never));
      }
    } catch (e) {
      // A refused pin is said at its row; the wizard goes back to the step that has it.
      const refused = pinProblem(e).pin;
      if (refused) {
        d.setPinRefused(refused);
        if (guided) setStep(stepOf("location"));
        // The quick form is one long page: the row's line is out of sight, so say it too.
        else Alert.alert(refused);
        submitting.current = false;
        setSaving(false);
        return;
      }
      // An alert, not a line out of sight at the far end of a long form
      // (and a screen reader reads an alert out by itself).
      Alert.alert(serverMessage(e, tm.createGroupFailed));
      submitting.current = false;
      setSaving(false);
    }
  };

  const { id } = WIZARD_STEPS[step - 1];
  // Sent to a step by the summary's Ændr: "Tilbage til opsummeringen" on it and
  // every step after, until the summary is reached again, by any way.
  const [fromSummary, setFromSummary] = useState(false);
  if (fromSummary && id === "review") setFromSummary(false);
  /**
   * Næste, never held up: a missing name is said at the summary, whose Opret
   * waits for it (as the web's). `toSummary`: then straight on to the summary.
   */
  const next = (toSummary = false) => {
    if (id === "review") return void submit();
    setStep(toSummary ? stepOf("review") : step + 1);
  };

  const { close } = useSaveHeader({
    dirty:
      !created &&
      (d.name !== "" ||
        d.about !== "" ||
        d.baseLocation !== null ||
        d.point !== null ||
        d.cover !== null ||
        d.coverUploading !== null ||
        d.kind !== null ||
        // By value: a kind's fields put back by hand are the defaults again.
        JSON.stringify(d.fields) !== JSON.stringify(CREATE_DEFAULTS) ||
        d.rules.some((r) => r.title || r.body) ||
        d.questions.some(Boolean)),
    saving,
    // Opret is the form's own button at its foot, and the wizard's on its review step (the web's);
    // the header has "Ryd alt" once a way in is chosen, until the group exists.
    onSave:
      mode && !created
        ? () => confirm(tm.startOverTitle, tm.startOverText, tm.startOverConfirm, onStartOver)
        : null,
    label: tm.startOverShort,
    pressableClean: true,
    back: mode === "guided" && !created ? () => (step === 1 ? setMode(null) : setStep(step - 1)) : null,
  });

  return (
    // A long form: the rules and questions at its foot must scroll above the keyboard (iOS).
    <ListScreen ref={scrollRef} dockSpace={dockSpace} automaticallyAdjustKeyboardInsets>
      <Stack.Screen options={{ title: tm.createGroup }} />

      {/* The group exists once the wizard is past its review: no form to switch to for it. */}
      {!created && <StartCards mode={mode} onPick={pick} disabled={saving} />}

      {mode === "quick" && <CreateGroupForm d={d} nameWarning={nameWarning} saving={saving} onSubmit={() => void submit()} />}
      {mode === "guided" && (
        <CreateGroupWizard
          d={d}
          step={step}
          go={setStep}
          change={(n) => {
            setFromSummary(true);
            setStep(n);
          }}
          backToSummary={fromSummary}
          names={names}
          created={created}
          saving={saving}
          headingRef={headingRef}
          onNext={next}
          onToName={showNameMissing}
          onGroup={() => created && router.replace(groupHref(created) as never)}
          onInvites={() =>
            created && router.push(stackHref(tab, `/grupper/${encodeURIComponent(created.slug)}/admin/invitationer`) as never)
          }
          onAdmin={() => created && router.push(stackHref(tab, `/grupper/${encodeURIComponent(created.slug)}/admin`) as never)}
        />
      )}
    </ListScreen>
  );
}

