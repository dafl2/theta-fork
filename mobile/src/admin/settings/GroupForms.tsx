import { useQueryClient } from "@tanstack/react-query";
import { Stack, useNavigation, useRouter } from "expo-router";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";

import { serverMessage } from "../../comments/hooks";
import { FEED_KEY } from "../../cachePolicy";
import { useApi } from "../../dm/hooks";
import { groupKey } from "../../group/hooks";
import { rootHref } from "../../shell/routes";
import { useShell } from "../../shell/Shell";
import { StackTabContext } from "../../shell/WebScreen";
import { ButtonRow, FieldRow, ListScreen, Section } from "../../ui/List";
import { useToast } from "../../ui/Toast";
import { useT } from "../../i18n";
import m from "../../i18n/messages/adminSettings";
import { subGroupsKey, useUpdateGroup } from "./hooks";
import { useAdminGroup, useAdminPush } from "../hooks";
import { MAX_CARDS, MAX_QUESTIONS, moved } from "./logic";
import { plainText } from "../../post/plainText";
import { cardToWrite, isTextCard, type CardWrite } from "../../../../next-app/lib/sidebarCards";
import type { Group } from "../../post/types";
import { directParent } from "../../group/subgroups";
import { EditToggle, OrderedRow, TextForm, Waiting } from "./parts";
import { sayOnIos } from "../../ui/LiveText";

/*
 * Gruppeindstillinger's pushed screens (next-app/app/grupper/[slug]/admin/indstillinger/page.tsx):
 * the name, the description, the application questions and the delete.
 */

export function GroupNameScreen({ slug }: { slug: string }) {
  const tm = useT(m);
  const { group, ref, wait } = useAdminGroup(slug);
  const update = useUpdateGroup(ref);
  if (!group) return <Waiting title={tm.name} {...wait} />;
  return (
    <TextForm
      title={tm.name}
      fields={[{ label: tm.groupName, initial: group.name, required: true, maxLength: 255 }]}
      failure={tm.saveFailed}
      onSave={([name]) => update({ name })}
    />
  );
}

export function GroupAboutScreen({ slug }: { slug: string }) {
  const tm = useT(m);
  const { group, ref, wait } = useAdminGroup(slug);
  const update = useUpdateGroup(ref);
  if (!group) return <Waiting title={tm.about} {...wait} />;
  return (
    <TextForm
      title={tm.about}
      fields={[{ label: tm.about, initial: group.description ?? "", multiline: true }]}
      failure={tm.saveFailed}
      onSave={([description]) => update({ description })}
    />
  );
}

/**
 * Ansøgningsspørgsmål: a list, saved as the WHOLE array on every change (the
 * field is one array on the group) — moves and deletes at once, a question's
 * text on its own screen. The web's blanks never reach the server here: a
 * question cannot be saved empty.
 */
export function QuestionsScreen({ slug }: { slug: string }) {
  const { dockSpace } = useShell();
  const navigation = useNavigation();
  const toast = useToast();
  const tm = useT(m);
  const push = useAdminPush(slug);
  const { group, ref, wait } = useAdminGroup(slug);
  const update = useUpdateGroup(ref);
  const [editing, setEditing] = useState(false);
  const questions = group?.applicationQuestions ?? [];
  const canMove = questions.length > 1;

  useLayoutEffect(() => {
    navigation.setOptions({ headerRight: canMove ? () => <EditToggle editing={editing} onToggle={() => setEditing((e) => !e)} /> : undefined });
  }, [navigation, canMove, editing]);

  if (!group) return <Waiting title={tm.applicationQuestions} {...wait} />;
  // A function of the group: the queue applies it to the list as the server last had it (hooks.ts).
  const save = (next: (list: string[]) => string[]) =>
    update((g) => ({ applicationQuestions: next(g.applicationQuestions) })).catch(() => toast(tm.changeNotSaved));
  // Keyed by the text (and which copy of it), so a row keeps its identity — VoiceOver's focus — when it moves.
  const keys = questions.map((q, i) => `${q}#${questions.slice(0, i).filter((x) => x === q).length}`);

  return (
    <ListScreen dockSpace={dockSpace}>
      <Stack.Screen options={{ title: tm.applicationQuestions }} />
      <Section footer={tm.questionsHelp(MAX_QUESTIONS)}>
        {questions.map((q, i) => (
          <OrderedRow
            key={keys[i]}
            index={i}
            count={questions.length}
            label={q}
            editing={editing && canMove}
            onOpen={() => push(`indstillinger-spoergsmaal-rediger?i=${i}`)}
            onMove={(by) => save((list) => moved(list, i, by))}
            // iOS's own lists delete on the swipe without asking; nothing here is hard to type again.
            onDelete={() => save((list) => list.filter((_, j) => j !== i))}
            confirmDelete
          />
        ))}
      </Section>
      {questions.length < MAX_QUESTIONS && (
        <Section>
          <ButtonRow label={tm.addQuestion} icon="add-circle-outline" onPress={() => push("indstillinger-spoergsmaal-rediger?i=ny")} />
        </Section>
      )}
    </ListScreen>
  );
}

/**
 * One question: `?i=N` (from 0) the one to edit, `?i=ny` a new one. The title
 * and label come from the route, not the list, so a save that changes the
 * list does not renumber — remount — the field under the reader.
 */
export function QuestionScreen({ slug, index }: { slug: string; index?: string }) {
  const { group, ref, wait } = useAdminGroup(slug);
  const update = useUpdateGroup(ref);
  const toast = useToast();
  const tm = useT(m);
  const navigation = useNavigation();
  const isNew = index === undefined || index === "ny";
  const i = isNew || !/^\d+$/.test(index) ? -1 : Number(index);
  // A number the list does not have (a stale link, a question removed meanwhile): said, and back.
  const gone = !!group && !isNew && !(i >= 0 && i < group.applicationQuestions.length);
  useEffect(() => {
    if (!gone) return;
    toast(tm.questionGone);
    navigation.goBack();
  }, [gone, toast, navigation, tm]);
  if (!group || gone) return <Waiting title={tm.question} {...wait} />;
  const label = isNew ? tm.newQuestion : tm.questionN(i + 1);
  return (
    <TextForm
      title={label}
      fields={[{ label, initial: isNew ? "" : group.applicationQuestions[i], required: true }]}
      failure={tm.saveFailed}
      onSave={([q]) =>
        update((g) => ({ applicationQuestions: isNew ? [...g.applicationQuestions, q] : g.applicationQuestions.map((x, j) => (j === i ? q : x)) }))
      }
    />
  );
}

type CardBody = CardWrite<Group["id"]>;
/**
 * What a save sends of the cards: the markdown, never the server's rendering,
 * and a list card (OSO-1510) as its kind and picks, so it stays one.
 */
const cardBodies = (g: Group): CardBody[] => (g.sidebarCards ?? []).map(cardToWrite);

/**
 * Kort under Om (OSO-594): the questions' list above, for the group's own
 * cards. Saved whole on every change; a card's title and text on its own screen.
 */
export function CardsScreen({ slug }: { slug: string }) {
  const { dockSpace } = useShell();
  const navigation = useNavigation();
  const toast = useToast();
  const tm = useT(m);
  const push = useAdminPush(slug);
  const { group, ref, wait } = useAdminGroup(slug);
  const update = useUpdateGroup(ref);
  const [editing, setEditing] = useState(false);
  const cards = group?.sidebarCards ?? [];
  const canMove = cards.length > 1;

  useLayoutEffect(() => {
    navigation.setOptions({ headerRight: canMove ? () => <EditToggle editing={editing} onToggle={() => setEditing((e) => !e)} /> : undefined });
  }, [navigation, canMove, editing]);

  // A copy without its cards (one cached before they existed) waits for the read: a save would drop them.
  if (!group?.sidebarCards) return <Waiting title={tm.cards} {...wait} />;
  const save = (next: (list: CardBody[]) => CardBody[]) =>
    update((g) => ({ sidebarCards: next(cardBodies(g)) })).catch(() => toast(tm.changeNotSaved));
  // As the questions' keys: a row keeps its identity (VoiceOver's focus) when it moves.
  const keys = cards.map((c, i) => `${c.title}#${cards.slice(0, i).filter((x) => x.title === c.title).length}`);

  return (
    <ListScreen dockSpace={dockSpace}>
      <Stack.Screen options={{ title: tm.cards }} />
      <Section footer={tm.cardsHelp(MAX_CARDS)}>
        {cards.map((c, i) => (
          <OrderedRow
            key={keys[i]}
            index={i}
            count={cards.length}
            label={c.title}
            // The optimistic write holds the markdown only until the server's rendering lands,
            // and a list card (OSO-1510) is written with no body at all.
            hint={(c.bodyBlocks ? plainText(c.bodyBlocks) : (c.body ?? "")).split("\n")[0]}
            editing={editing && canMove}
            // A list card is changed on the web (OSO-1510); here it moves and goes.
            onOpen={() => (isTextCard(c) ? push(`indstillinger-kort-rediger?i=${i}`) : toast(tm.cardOnWeb))}
            onMove={(by) => save((list) => moved(list, i, by))}
            onDelete={() => save((list) => list.filter((_, j) => j !== i))}
            confirmDelete
          />
        ))}
      </Section>
      {cards.length < MAX_CARDS && (
        <Section>
          <ButtonRow label={tm.addCard} icon="add-circle-outline" onPress={() => push("indstillinger-kort-rediger?i=ny")} />
        </Section>
      )}
    </ListScreen>
  );
}

/** One card: `?i=N` (from 0) the one to edit, `?i=ny` a new one. Title ≤ 80, text ≤ 10,000 (the server's). */
export function CardScreen({ slug, index }: { slug: string; index?: string }) {
  const { group, ref, wait } = useAdminGroup(slug);
  const update = useUpdateGroup(ref);
  const toast = useToast();
  const tm = useT(m);
  const navigation = useNavigation();
  const isNew = index === undefined || index === "ny";
  const i = isNew || !/^\d+$/.test(index) ? -1 : Number(index);
  const card = group?.sidebarCards?.[i];
  // A list card has no text to edit here (OSO-1510): as good as gone for this screen.
  const gone = !!group?.sidebarCards && !isNew && (!card || !isTextCard(card));
  useEffect(() => {
    if (!gone) return;
    toast(tm.cardGone);
    navigation.goBack();
  }, [gone, toast, navigation, tm]);
  // As the list: no edit before the cards are known.
  if (!group?.sidebarCards || gone) return <Waiting title={tm.card} {...wait} />;
  return (
    <TextForm
      title={isNew ? tm.newCard : tm.cardN(i + 1)}
      fields={[
        { label: tm.cardTitle, initial: card?.title ?? "", required: true, maxLength: 80 },
        { label: tm.cardBody, initial: card?.body ?? "", multiline: true, required: true, maxLength: 10_000 },
      ]}
      failure={tm.saveFailed}
      onSave={([title, body]) =>
        update((g) => {
          const list = cardBodies(g);
          return { sidebarCards: isNew ? [...list, { title, body }] : list.map((x, j) => (j === i ? { title, body } : x)) };
        })
      }
    />
  );
}

/**
 * Slet gruppe — the web's type-the-name dialog as a pushed screen. On success
 * the whole stack goes (the group, its admin, this) back to the tab's root —
 * the Grupper tab's, from a cold link with nothing below — and the group
 * leaves the caches; the web stays on a blank page (§3 #56). On Beskeder's
 * stack, back to the conversation the group was opened from (OSO-1163), not
 * the inbox.
 */
export function DeleteGroupScreen({ slug }: { slug: string }) {
  const api = useApi();
  const qc = useQueryClient();
  const router = useRouter();
  const navigation = useNavigation();
  const stack = useContext(StackTabContext);
  const toast = useToast();
  const tm = useT(m);
  const { dockSpace } = useShell();
  const { group, wait } = useAdminGroup(slug);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The caches are emptied when this screen goes, not before: the pop (or
  // replace) unmounts every screen of the dead group in the same commit, so no
  // mounted observer is left to read it again and collect a 404.
  const dropCaches = useRef<(() => void) | null>(null);
  useEffect(() => () => dropCaches.current?.(), []);
  if (!group) return <Waiting title={tm.deleteGroup} {...wait} />;

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.deleteGroup(slug);
      const parent = directParent(group);
      dropCaches.current = () => {
        for (const ref of new Set([slug, group.slug])) {
          void qc.cancelQueries({ queryKey: groupKey(ref) });
          qc.removeQueries({ queryKey: groupKey(ref) });
        }
        void qc.invalidateQueries({ queryKey: ["groups"] });
        void qc.invalidateQueries({ queryKey: FEED_KEY });
        // A sub-group: its parent's document counts it, and its list shows it.
        if (parent) {
          void qc.invalidateQueries({ queryKey: groupKey(parent.slug), exact: true });
          void qc.invalidateQueries({ queryKey: subGroupsKey(parent.slug) });
        }
      };
      // Beskeder's stack: popped to the topmost conversation ("[id]") under it.
      const routes = navigation.getState()?.routes ?? [];
      let thread = -1;
      if (stack === "beskeder") routes.forEach((r, i) => r.name === "[id]" && (thread = i));
      if (thread >= 0) router.dismiss(routes.length - 1 - thread);
      else if (router.canDismiss()) router.dismissAll();
      else router.replace(rootHref("grupper") as never);
      toast(tm.groupDeleted);
    } catch (e) {
      // The server's reason: "Slet eller flyt gruppens undergrupper, før du sletter gruppen." (422).
      const text = serverMessage(e, tm.deleteGroupFailed);
      setError(text);
      sayOnIos(text);
      setBusy(false);
    }
  };

  return (
    <ListScreen dockSpace={dockSpace}>
      <Stack.Screen options={{ title: tm.deleteGroup }} />
      <Section footer={tm.deleteGroupWarning(group.name)}>
        {null}
      </Section>
      <Section>
        <FieldRow
          label={tm.typeNameToConfirm}
          value={typed}
          onChangeText={setTyped}
          placeholder={group.name}
          autoCapitalize="none"
          autoCorrect={false}
          error={error}
          errorQuietOnIos
        />
      </Section>
      <Section>
        <ButtonRow label={busy ? tm.deleting : tm.deleteGroup} destructive busy={busy} disabled={typed.trim() !== group.name} onPress={remove} />
      </Section>
    </ListScreen>
  );
}
