/* Compiled from restore_cases.ts by build/typescript.mjs; edit that file. */ /* The ways a page comes up that are no first visit, each one arrangement this user's
   stores hold, as the runtime declares them (state/restore-state.ts). */
import { USER_VIEW_RESTORE_CASES } from "/runtime/check-api.js";

/** Each case: its name, and the key its arrangement is stored under. */
export function declared()                                  {
  return USER_VIEW_RESTORE_CASES.map(({ name, key }) => ({ name, key }));
}

/** Leave this user's stores holding the arrangement of the case `name` and nothing
 *  else. */
export function arrange(name        )       {
  const restored = USER_VIEW_RESTORE_CASES.find((one) => one.name === name);
  if (!restored) throw new Error(`the runtime declares no restore case ${name}`);
  localStorage.clear();
  sessionStorage.clear();
  const store = restored.store === "session" ? sessionStorage : localStorage;
  store.setItem(restored.key, restored.value);
}
