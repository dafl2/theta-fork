"use client";

import { useId, useState, type ReactNode } from "react";
import { PlaceField } from "@/components/PlaceField";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Fold } from "@/components/ui/Fold";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/groupCreate";
import { hasMoreSettings } from "@/lib/groupKinds";
import {
  AboutField,
  CHEVRON_DOWN,
  ChatChoice,
  CoverField,
  Icon,
  NameField,
  Notice,
  PrivacyChoice,
  QuestionsEditor,
  RulesEditor,
  SubGroupsEditor,
  TabsChoice,
  WAITING_CLASS,
  type Answers,
} from "./parts";

/**
 * HURTIG OPRETTELSE (OSO-1174): every answer on one flat card, no kinds, each
 * setting at the same level as the fields. The Undergruppe switch shows only
 * once the wizard has turned a sub-group on (`showSubGroup`), and never for a
 * sub-group being made. Opret can always be pressed: without a name it says
 * so in a box above it, and makes nothing.
 */
export function QuickForm({
  answers,
  namePlaceholder,
  aboutPlaceholder,
  showSubGroup,
  who,
  cover,
  nameId,
  nameError,
  nameWarning,
  autoFocusName,
  submitLabel,
  creating,
  createFailed,
  createFailedText,
  pinProblem,
  onSubmit,
}: {
  answers: Answers;
  namePlaceholder: string;
  aboutPlaceholder: string;
  showSubGroup: boolean;
  /** A sub-group's "Hvem kan finde og blive medlem?" (D17), in place of Synlighed; absent for a top-level group. */
  who?: ReactNode;
  cover: ReactNode;
  nameId: string;
  nameError: boolean;
  /** Opret pressed without a name, and none yet: a warning above Opret, which waits for the name. */
  nameWarning: boolean;
  autoFocusName: boolean;
  submitLabel: string;
  creating: boolean;
  createFailed: boolean;
  /** What to say when it failed; the generic "Prøv igen" when absent. */
  createFailedText?: string;
  /** The server's refusal of the pin, if that was why the create failed. */
  pinProblem: { pin?: string };
  onSubmit: () => void;
}) {
  const t = useT(m);
  const ids = useId();
  const [moreAsked, setMore] = useState(() => hasMoreSettings({ ...answers, ...answers.place }));
  // A pin the server refused, stopped at Opret: its field must be in sight.
  const more = moreAsked || !!pinProblem.pin;
  return (
    <Card className="space-y-5 p-4">
      <NameField
        id={nameId}
        answers={answers}
        placeholder={namePlaceholder}
        error={nameError && !answers.name.trim()}
        autoFocus={autoFocusName}
      />
      <AboutField id={`${ids}-about`} answers={answers} placeholder={aboutPlaceholder} />
      {who ?? <PrivacyChoice answers={answers} />}
      <CoverField>{cover}</CoverField>
      {/* The rest is optional: "Hurtig" keeps its promise, and what was set in the wizard opens it. */}
      <div>
        <button
          type="button"
          aria-expanded={more}
          aria-controls={`${ids}-more`}
          onClick={() => setMore((o) => !o)}
          className="-ml-1 inline-flex min-h-11 items-center gap-1.5 rounded-lg px-1 text-sm font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Icon
            paths={CHEVRON_DOWN}
            size={18}
            className={`transition-transform duration-300 motion-reduce:transition-none ${more ? "rotate-180" : ""}`}
          />
          {t.moreSettings}
        </button>
        <Fold open={more}>
          <span id={`${ids}-more`} className="block space-y-5 pt-3">
          <PlaceField areas value={answers.place} onChange={answers.setPlace} error={pinProblem.pin} active={more} />
          <ChatChoice answers={answers} />
          {showSubGroup && (
            <SubGroupsEditor answers={answers} title={t.stepSubGroup} help={t.subGroupHelp} />
          )}
          <TabsChoice answers={answers} />

          <RulesEditor
            answers={answers}
            help={
              <>
                {t.rulesHelp}
                <br />
                {t.rulesHelpModeration}
                <br />
                {t.rulesChangeLater}
              </>
            }
          />
          <QuestionsEditor answers={answers} help={t.questionsHelp} locked={t.questionsLocked} />
          </span>
        </Fold>
      </div>

      <div>
        {/* Fades in as the card grows to fit it. The box stays drawn while it folds, so it can fold
            smoothly; what is read out is the line below, put in when the warning comes. */}
        <Fold open={nameWarning}>
          <span className="block pb-4">
            <Notice id={`${ids}-name-missing`} tone="warn" title={t.nameMissingTitle} text={t.nameMissingText} />
          </span>
        </Fold>
        {nameWarning && (
          <p role="alert" className="sr-only">
            {t.nameMissingTitle}. {t.nameMissingText}
          </p>
        )}
        <div className="flex justify-end pt-1">
          <Button
            type="button"
            onClick={() => !nameWarning && onSubmit()}
            disabled={creating}
            aria-disabled={nameWarning || undefined}
            aria-describedby={nameWarning ? `${ids}-name-missing` : undefined}
            className={WAITING_CLASS}
          >
            {creating ? t.creating : submitLabel}
          </Button>
        </div>
      </div>
      {createFailed && !pinProblem.pin && (
        <p role="alert" className="text-center text-sm text-destructive">
          {createFailedText ?? t.createGroupFailed}
        </p>
      )}
    </Card>
  );
}
