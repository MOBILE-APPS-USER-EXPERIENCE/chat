import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Label, ScrollView, Spinner, Text, XStack, YStack } from "tamagui";

import ConfirmDialog from "@/components/confirm-dialog";
import { Button, Input, TextArea } from "@/components/controls";
import Header from "@/components/header";
import { FontSize, Spacing } from "@/config/layout";
import type { ReminderPayload, ReminderState } from "@/envelope";
import { useChat } from "@/hooks/use-chat";
import { useChatTimeline } from "@/hooks/use-chat-timeline";
import { useNow } from "@/hooks/use-now";
import { useOutbox } from "@/hooks/use-outbox";
import { useProfiles } from "@/hooks/use-profiles";
import { chatWriter } from "@/messaging/runtime";
import { useSession } from "@/session";
import { newId } from "@/storage";
import { chatAccess } from "@/utils/chat-access";
import { chatTitle } from "@/utils/chat-actions";
import { formatClock } from "@/utils/format-date-times";
import {
  addDays,
  atMinutes,
  defaultDue,
  formatCountdown,
  formatDue,
  MAX_REMINDER_NOTE,
  MAX_REMINDER_TITLE,
  minutesOfDay,
  reminderInputError,
  sortReminders,
  startOfDay,
  TIME_STEP_MINUTES,
} from "@/utils/lab-reminders";
import { describeSendError } from "@/utils/strict-outbox";
import { profileName } from "@/utils/strict-timeline";

/** Quick picks: tap instead of typing a date or a time. */
const DAY_PICKS = [
  { label: "Heute", days: 0 },
  { label: "Morgen", days: 1 },
  { label: "In 1 Woche", days: 7 },
] as const;
const TIME_PICKS = [8, 10, 12, 14, 16, 18].map((hour) => hour * 60);

type Draft = { rid: string | null; title: string; note: string; due: number };

function Chip({ label, selected, onPress }: Readonly<{ label: string; selected: boolean; onPress: () => void }>) {
  return (
    <Button size="sm" aria-pressed={selected} onPress={onPress}
      {...(selected ? { backgroundColor: "accent" as const, color: "accentContrast" as const } : {})}>
      {label}
    </Button>
  );
}

function Stepper({ label, value, onStep }: Readonly<{ label: string; value: string; onStep: (direction: -1 | 1) => void }>) {
  return (
    <XStack items="center" gap={Spacing.two}>
      <Button size="sm" aria-label={`${label} früher`} onPress={() => onStep(-1)}>◀</Button>
      <Text flex={1} text="center" color="text" fontWeight="600" aria-live="polite">{value}</Text>
      <Button size="sm" aria-label={`${label} später`} onPress={() => onStep(1)}>▶</Button>
    </XStack>
  );
}

function ReminderForm({ draft, nowMs, busy, error, onChange, onSave, onCancel }: Readonly<{
  draft: Draft;
  nowMs: number;
  busy: boolean;
  error: string | undefined;
  onChange: (draft: Draft) => void;
  onSave: () => void;
  onCancel: () => void;
}>) {
  const validation = reminderInputError({ ...draft, isNew: draft.rid === null }, nowMs);
  const today = startOfDay(nowMs);
  const minutes = minutesOfDay(draft.due);
  const setDay = (day: number) => onChange({ ...draft, due: atMinutes(day, minutes) });
  const setMinutes = (value: number) => onChange({ ...draft, due: atMinutes(draft.due, value) });

  return (
    <YStack backgroundColor="backgroundElement" rounded={Spacing.two} p={Spacing.three} gap={Spacing.three}>
      <Text color="text" fontWeight="600" fontSize={FontSize.large}>
        {draft.rid === null ? "Neuer Termin" : "Termin bearbeiten"}
      </Text>
      <YStack gap={Spacing.one}>
        <Label htmlFor="reminder-title">Titel</Label>
        <Input id="reminder-title" value={draft.title} maxLength={MAX_REMINDER_TITLE}
          placeholder="z. B. Abgabe Versuch 2" color="text" placeholderTextColor="textSecondary"
          borderColor="backgroundSelected" h={Spacing.inputHeight}
          onChangeText={(title) => onChange({ ...draft, title })} />
      </YStack>
      <YStack gap={Spacing.two}>
        <Label>Datum</Label>
        <XStack gap={Spacing.two} flexWrap="wrap">
          {DAY_PICKS.map((pick) => {
            const day = addDays(today, pick.days);
            return <Chip key={pick.label} label={pick.label} selected={startOfDay(draft.due) === day}
              onPress={() => setDay(day)} />;
          })}
        </XStack>
        <Stepper label="Datum" value={formatDue(draft.due).slice(0, -6)}
          onStep={(direction) => onChange({ ...draft, due: addDays(draft.due, direction) })} />
      </YStack>
      <YStack gap={Spacing.two}>
        <Label>Uhrzeit</Label>
        <XStack gap={Spacing.two} flexWrap="wrap">
          {TIME_PICKS.map((value) => (
            <Chip key={value} label={formatClock(atMinutes(today, value))} selected={minutes === value}
              onPress={() => setMinutes(value)} />
          ))}
        </XStack>
        <Stepper label="Uhrzeit" value={formatClock(draft.due)}
          onStep={(direction) => setMinutes(minutes + direction * TIME_STEP_MINUTES)} />
      </YStack>
      <YStack gap={Spacing.one}>
        <Label htmlFor="reminder-note">Notiz (optional)</Label>
        <TextArea id="reminder-note" value={draft.note} maxLength={MAX_REMINDER_NOTE}
          placeholder="z. B. Raum B 104, Protokoll mitbringen" color="text" placeholderTextColor="textSecondary"
          borderColor="backgroundSelected" onChangeText={(note) => onChange({ ...draft, note })} />
      </YStack>
      <Text color="textSecondary" fontSize={FontSize.small}>
        {`${formatDue(draft.due)} · ${formatCountdown(draft.due, nowMs)}`}
      </Text>
      {(validation ?? error) && <Text color="error">{validation ?? error}</Text>}
      <XStack gap={Spacing.two}>
        <Button flex={1} variant="quiet" color="text" disabled={busy} onPress={onCancel}>Abbrechen</Button>
        <Button flex={1} disabled={busy || validation !== null} onPress={onSave}
          backgroundColor="accent" color="accentContrast">
          {busy ? <Spinner color="accentContrast" /> : "Speichern"}
        </Button>
      </XStack>
    </YStack>
  );
}

function ReminderCard({ reminder, nowMs, author, readOnly, busy, onToggleDone, onEdit, onDelete }: Readonly<{
  reminder: ReminderState;
  nowMs: number;
  author: string;
  readOnly: boolean;
  busy: boolean;
  onToggleDone: () => void;
  onEdit: () => void;
  onDelete: () => void;
}>) {
  const overdue = !reminder.done && reminder.due < nowMs;
  return (
    <YStack backgroundColor="backgroundElement" rounded={Spacing.two} p={Spacing.three} gap={Spacing.one}
      opacity={reminder.done ? 0.6 : 1}>
      <Text color="text" fontWeight="600" textDecorationLine={reminder.done ? "line-through" : "none"}>
        {reminder.title}
      </Text>
      <Text color={overdue ? "error" : "textSecondary"} fontSize={FontSize.small}>
        {reminder.done ? `${formatDue(reminder.due)} · erledigt` : `${formatDue(reminder.due)} · ${formatCountdown(reminder.due, nowMs)}`}
      </Text>
      {reminder.note !== null && <Text color="text" fontSize={FontSize.medium}>{reminder.note}</Text>}
      <Text color="textSecondary" fontSize={FontSize.zero}>{`Erstellt von ${author}`}</Text>
      {!readOnly && (
        <XStack gap={Spacing.two} pt={Spacing.one} flexWrap="wrap">
          <Button size="sm" disabled={busy} onPress={onToggleDone}>
            {reminder.done ? "Wieder offen" : "✓ Erledigt"}
          </Button>
          <Button size="sm" variant="quiet" color="text" disabled={busy} onPress={onEdit}>Bearbeiten</Button>
          <Button size="sm" variant="quiet" color="error" disabled={busy} onPress={onDelete}>Löschen</Button>
        </XStack>
      )}
    </YStack>
  );
}

/**
 * "Termine" of one lab chat (ADR-013): every member can add, change, finish and delete
 * reminders. They are envelope events in this chat, so each lab group has its own.
 */
export default function RemindersScreen() {
  const { chatId: param } = useLocalSearchParams<{ chatId: string }>();
  const chatId = Number(param);
  const session = useSession();
  const selfUserid = session.status === "signed_in" ? session.account.userid : "";
  const { chat, loading: chatLoading } = useChat(chatId);
  const outbox = useOutbox(chatId);
  const timeline = useChatTimeline(chatId, selfUserid, outbox.pending);
  const { profiles } = useProfiles();
  const nowMs = useNow(30_000);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [deleting, setDeleting] = useState<ReminderState | null>(null);

  const readOnly = chat === null || chatAccess(chat) !== "active";
  const reminders = sortReminders(timeline.projection?.reminders ?? []);

  async function send(payload: ReminderPayload): Promise<boolean> {
    setBusy(true);
    setError(undefined);
    try {
      // Queued in the outbox: shown at once, sent when online.
      await chatWriter.setReminder(chatId, payload);
      return true;
    } catch (caughtError) {
      console.warn("Saving a reminder failed.", caughtError);
      setError(describeSendError(caughtError));
      return false;
    } finally {
      setBusy(false);
    }
  }

  function change(reminder: ReminderState, state: ReminderPayload["state"]) {
    void send({
      rid: reminder.rid, title: reminder.title, due: reminder.due, state,
      ...(reminder.note !== null ? { note: reminder.note } : {}),
    });
  }

  async function save() {
    if (draft === null) return;
    const saved = await send({
      rid: draft.rid ?? newId(), title: draft.title, due: draft.due, note: draft.note, state: "open",
    });
    if (saved) setDraft(null);
  }

  if (chat === null) {
    return (
      <YStack flex={1} backgroundColor="background">
        <Header title="Termine" />
        <YStack flex={1} items="center" justify="center" px={Spacing.four}>
          {chatLoading ? <Spinner size="large" color="accent" />
            : <Text color="textSecondary">Dieser Chat ist nicht mehr verfügbar.</Text>}
        </YStack>
      </YStack>
    );
  }

  return (
    <YStack flex={1} backgroundColor="background">
      <Header title={`Termine · ${chatTitle(chat)}`} />
      <ScrollView>
        <YStack px={Spacing.four} pb={Spacing.four} gap={Spacing.three}>
          {draft !== null ? (
            <ReminderForm draft={draft} nowMs={nowMs} busy={busy} error={error} onChange={setDraft}
              onSave={() => void save()} onCancel={() => { setDraft(null); setError(undefined); }} />
          ) : !readOnly && (
            <Button h={Spacing.inputHeight} backgroundColor="accent" color="accentContrast"
              onPress={() => setDraft({ rid: null, title: "", note: "", due: defaultDue(nowMs) })}>
              + Neuer Termin
            </Button>
          )}
          {draft === null && error && <Text color="error">{error}</Text>}
          {timeline.loading ? (
            <Spinner color="accent" />
          ) : reminders.length === 0 ? (
            <Text color="textSecondary">Noch keine Termine. Leg die nächste Abgabe oder Präsentation an.</Text>
          ) : (
            reminders.map((reminder) => (
              <ReminderCard key={reminder.rid} reminder={reminder} nowMs={nowMs}
                author={profileName(reminder.createdBy, profiles)} readOnly={readOnly} busy={busy}
                onToggleDone={() => change(reminder, reminder.done ? "open" : "done")}
                onEdit={() => setDraft({ rid: reminder.rid, title: reminder.title, note: reminder.note ?? "", due: reminder.due })}
                onDelete={() => setDeleting(reminder)} />
            ))
          )}
        </YStack>
      </ScrollView>
      <ConfirmDialog
        visible={deleting !== null}
        title="Termin löschen"
        message={deleting === null ? "" : `„${deleting.title}“ für alle in diesem Chat löschen?`}
        confirmLabel="Löschen"
        cancelLabel="Abbrechen"
        onConfirm={() => {
          if (deleting !== null) change(deleting, "deleted");
          setDeleting(null);
        }}
        onCancel={() => setDeleting(null)}
      />
    </YStack>
  );
}
