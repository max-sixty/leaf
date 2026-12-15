/* A box's dictation (dictation.js, `createDictation`) as an atom its box reads: where
   it stands (`phase`), what it says meanwhile (`status`), the error it last failed with,
   and the acts the box asks of it (`slot`). The recognition module loads only as the
   user first dictates. A dictation writes into the box it began in while that box
   stands, and else into the box for the same draft the user is in, so a reply keeps
   listening as its thread moves between surfaces (`sharedDictationAtom`, keyed by the
   draft). A revision of the document stops it, as do the box's send and its closing.
   Each box marks the user writing in it while its dictation runs. */
import { Atom } from "/vendor/effect-ui.js";
import { readAtom } from "../../base/state-atom.js";
import { getService } from "../../base/document-context.js";
import { focusDestination, focused } from "../../dom/focus.js";
import { applicationState } from "../../state/semantic-state.js";
import { Notifications } from "../../transport/notifications.js";
import type { createDictation } from "./dictation.js";

type DictationPhase = ReturnType<typeof createDictation>["phase"];
// What a dictation reads of a box and writes into it.
type DictatedField = HTMLElement & {
  readonly value: string;
  edit: (text: string) => void;
};

export function makeDictationAtom() {
  return Atom.make((get) => {
    const fields = new Set<DictatedField>();
    let target: DictatedField | null = null;
    let dictation: ReturnType<typeof createDictation> | null = null;
    let loading = false;
    let generation = 0;
    let loadingFailure = "";
    let stopRevision: (() => void) | null = null;
    let writingNow = false;
    let lastWords = "";

    const phase = (): DictationPhase =>
      loading ? "starting" : (dictation?.phase ?? "idle");
    const activeField = (): DictatedField | null => {
      if (target?.isConnected) return target;
      const current = focused(readAtom);
      for (const field of fields)
        if (field === current && field.isConnected) return field;
      for (const field of fields) if (field.isConnected) return field;
      return null;
    };
    const notify = () => {
      if (phase() === "idle") {
        stopRevision?.();
        stopRevision = null;
      }
      Atom.batch(() => get.setSelf(snapshot()));
    };
    const cancel = () => {
      stopRevision?.();
      stopRevision = null;
      generation += 1;
      const dirty = loading || Boolean(loadingFailure);
      loading = false;
      loadingFailure = "";
      dictation?.cancel();
      if (dirty) notify();
    };
    const activate = async (field: DictatedField) => {
      const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
      if (!Recognition) return;
      target = field;
      lastWords = field.value;
      if (loading) return cancel();
      if (dictation && dictation.phase !== "idle") return dictation.stop();
      focusDestination(field, "return");
      const revision = applicationState.peek().document.revision;
      stopRevision ??= applicationState
        .select((root) => root.document.revision)
        .subscribe((next) => {
          if (next !== revision) cancel();
        });
      if (!dictation) {
        const currentGeneration = ++generation;
        loading = true;
        loadingFailure = "";
        notify();
        let createDictation;
        try {
          ({ createDictation } = await import("./dictation.js"));
        } catch (error) {
          if (currentGeneration !== generation) return;
          loading = false;
          loadingFailure = "Dictation couldn’t start";
          notify();
          getService(Notifications).announce(loadingFailure);
          throw error;
        }
        if (currentGeneration !== generation) return;
        loading = false;
        dictation = createDictation({
          Recognition,
          language: document.documentElement.lang || navigator.language,
          read: () => activeField()?.value ?? lastWords,
          write: (words) => {
            lastWords = words;
            const live = activeField();
            if (!live) return;
            writingNow = true;
            try {
              live.edit(words);
            } finally {
              writingNow = false;
            }
          },
          changed: notify,
          announce: (news) => getService(Notifications).announce(news),
        });
      }
      dictation.start();
    };
    const edited = () => {
      if (loadingFailure) {
        loadingFailure = "";
        notify();
      }
      dictation?.edited();
      if (loading) cancel();
    };
    const slot = {
      // Whether the dictation writes now, or `words` are the words it last wrote, as
      // another view of the draft hears them after it wrote them.
      writing: (words?: string) =>
        writingNow || (words !== undefined && words === lastWords),
      activate,
      edited,
      cancel,
      attach: (field: DictatedField) => fields.add(field),
      release: (field: DictatedField) => {
        fields.delete(field);
        if (target === field) target = null;
      },
    };
    const snapshot = () => ({
      // Whether the platform recognises speech: Firefox doesn't, and WebKit does only
      // under its prefix.
      offered: Boolean(window.SpeechRecognition ?? window.webkitSpeechRecognition),
      phase: phase(),
      status: loading
        ? "Starting microphone…"
        : loadingFailure || dictation?.status || "",
      failure: loadingFailure ? "start" : (dictation?.failure?.error ?? null),
      slot,
    });
    get.addFinalizer(cancel);
    return snapshot();
  });
}

// Shared dictation atoms keyed by `dictationKey`, so a thread reply keeps listening when
// its editor remounts on another surface (records/thread/replies.js). The atom's
// finalizer cancels recognition automatically once no surface or presentation pass holds
// a subscription.
export const sharedDictationAtom = Atom.family((_key: string) => makeDictationAtom());
