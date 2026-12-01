"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Group } from "@theta/api-client";
import {
  MAX_GROUP_RULES,
  createGroupRule,
  deleteGroupRule,
  updateGroupRule,
  type GroupRule,
} from "@/lib/api/groupRules";
import { invalidateGroupRules, useGroupRules } from "@/lib/hooks/useGroupRules";
import { errorText } from "@/lib/errors";
import { Button } from "./ui/Button";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import { Input } from "./ui/Input";
import { useT } from "@/lib/i18n/client";
import common from "@/lib/i18n/messages/common";
import m from "@/lib/i18n/messages/cGroupRules";

/**
 * The admin's rule editor (OSO-648) — numbered single rules instead of the
 * old free-text blob, so moderation can cite "regel 3" and the number means
 * something. Lives on Gruppeindstillinger where the textarea used to be.
 *
 * Every mutation writes straight through and invalidates the shared
 * `useGroupRules` list — a rule list is not a form with a save button,
 * because half its verbs (move, delete) are list operations that renumber the
 * neighbours server-side.
 */
export function GroupRulesEditor({ group }: { group: Group }) {
  const t = useT(m);
  const tc = useT(common);
  const queryClient = useQueryClient();
  const query = useGroupRules(group.slug);
  const rules = query.data ?? [];

  const [newTitle, setNewTitle] = useState("");
  const [newBody, setNewBody] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editBody, setEditBody] = useState("");
  const [deletingRule, setDeletingRule] = useState<GroupRule | null>(null);
  const [error, setError] = useState<string | null>(null);

  const onDone = () => {
    setError(null);
    invalidateGroupRules(queryClient);
  };
  // The server's own Danish sentence where it sent one — the 15-cap, a too-
  // long body — instead of one fixed string for every distinct failure.
  const onError = (err: unknown) =>
    setError(errorText(err, t.saveFailed));

  const create = useMutation({
    mutationFn: () =>
      createGroupRule(group.slug, {
        title: newTitle.trim(),
        body: newBody.trim() || null,
      }),
    onSuccess: () => {
      setNewTitle("");
      setNewBody("");
      setShowAdd(false);
      onDone();
    },
    onError,
  });

  const update = useMutation({
    mutationFn: (input: {
      ruleId: number;
      title?: string;
      body?: string | null;
    }) =>
      updateGroupRule(group.slug, input.ruleId, {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.body !== undefined ? { body: input.body } : {}),
      }),
    onSuccess: () => {
      setEditingId(null);
      onDone();
    },
    onError,
  });

  const move = useMutation({
    mutationFn: (input: { ruleId: number; position: number }) =>
      updateGroupRule(group.slug, input.ruleId, { position: input.position }),
    onSuccess: onDone,
    onError,
  });

  const remove = useMutation({
    mutationFn: (ruleId: number) => deleteGroupRule(group.slug, ruleId),
    onSuccess: () => {
      setDeletingRule(null);
      onDone();
    },
    onError: (err: unknown) => {
      setDeletingRule(null);
      onError(err);
    },
  });

  const isPending =
    create.isPending || update.isPending || move.isPending || remove.isPending;

  const startEdit = (rule: GroupRule) => {
    setEditingId(rule.id);
    setEditTitle(rule.title);
    setEditBody(rule.body ?? "");
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        {/* Its section's heading on the settings page, styled as the others there (OSO-1339). */}
        <h2 className="font-semibold text-foreground">{t.rules}</h2>
        <span className="text-xs text-subtle-foreground">
          {rules.length}/{MAX_GROUP_RULES}
        </span>
      </div>
      <p className="text-xs text-muted-foreground mb-2">
        {t.intro}
      </p>

      {error && (
        <p className="text-xs text-destructive-muted-foreground mb-2">{error}</p>
      )}

      {rules.length > 0 && (
        <ol className="space-y-2 mb-3">
          {rules.map((rule, index) => (
            <li
              key={rule.id}
              className="rounded-lg border border-border bg-surface p-3"
            >
              {editingId === rule.id ? (
                <div className="space-y-2">
                  <Input
                    type="text"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    maxLength={120}
                    aria-label={t.titleOf(rule.position)}
                  />
                  <textarea
                    value={editBody}
                    onChange={(e) => setEditBody(e.target.value)}
                    rows={2}
                    maxLength={8000}
                    aria-label={t.bodyOf(rule.position)}
                    placeholder={t.bodyPlaceholder}
                    className="w-full rounded-lg border border-border-strong bg-surface px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:border-transparent resize-vertical"
                  />
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      disabled={isPending || editTitle.trim() === ""}
                      onClick={() => {
                        const title = editTitle.trim();
                        const body = editBody.trim() || null;
                        update.mutate({
                          ruleId: rule.id,
                          ...(title !== rule.title ? { title } : {}),
                          ...(body !== (rule.body ?? null) ? { body } : {}),
                        });
                      }}
                    >
                      {tc.save}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setEditingId(null)}
                    >
                      {t.cancel}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-foreground">
                      {rule.position}. {rule.title}
                    </p>
                    {rule.body && (
                      <p className="text-xs text-muted-foreground mt-0.5 whitespace-pre-wrap">
                        {rule.body}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        move.mutate({ ruleId: rule.id, position: rule.position - 1 })
                      }
                      disabled={isPending || index === 0}
                      aria-label={t.moveUp(rule.position)}
                      className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-surface-2 disabled:opacity-30 transition-colors"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="18 15 12 9 6 15" /></svg>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        move.mutate({ ruleId: rule.id, position: rule.position + 1 })
                      }
                      disabled={isPending || index === rules.length - 1}
                      aria-label={t.moveDown(rule.position)}
                      className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-surface-2 disabled:opacity-30 transition-colors"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9" /></svg>
                    </button>
                    <button
                      type="button"
                      onClick={() => startEdit(rule)}
                      disabled={isPending}
                      className="p-1 text-xs text-primary hover:underline font-medium"
                    >
                      {t.edit}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeletingRule(rule)}
                      disabled={isPending}
                      className="p-1 text-xs text-destructive-muted-foreground hover:underline font-medium"
                    >
                      {tc.delete}
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}

      {rules.length === 0 && !query.isLoading && !showAdd && (
        <p className="text-xs text-subtle-foreground mb-2">
          {t.noRulesYet}
        </p>
      )}

      {showAdd ? (
        <div className="rounded-lg border border-border bg-surface p-3 space-y-2">
          <Input
            type="text"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            maxLength={120}
            placeholder={t.newTitlePlaceholder(rules.length + 1)}
            aria-label={t.newTitleLabel}
          />
          <textarea
            value={newBody}
            onChange={(e) => setNewBody(e.target.value)}
            rows={2}
            maxLength={8000}
            placeholder={t.bodyPlaceholder}
            aria-label={t.newBodyLabel}
            className="w-full rounded-lg border border-border-strong bg-surface px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:border-transparent resize-vertical"
          />
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={isPending || newTitle.trim() === ""}
              onClick={() => create.mutate()}
            >
              {tc.add}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setShowAdd(false)}>
              {t.cancel}
            </Button>
          </div>
        </div>
      ) : (
        <Button
          size="sm"
          variant="outline"
          disabled={rules.length >= MAX_GROUP_RULES}
          onClick={() => setShowAdd(true)}
        >
          {t.addRule}
        </Button>
      )}

      <ConfirmDialog
        open={deletingRule != null}
        title={t.deleteTitle}
        description={
          deletingRule
            ? t.deleteBody(deletingRule.position, deletingRule.title)
            : ""
        }
        confirmLabel={tc.delete}
        variant="destructive"
        pending={remove.isPending}
        onConfirm={() => deletingRule && remove.mutate(deletingRule.id)}
        onCancel={() => setDeletingRule(null)}
      />
    </div>
  );
}
