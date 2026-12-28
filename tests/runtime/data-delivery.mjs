/* A data delivery for runtime tests: hands the accepted data to its readings
   (`deliverData`, host/data.ts), and settles once the page has drawn what they read. */
import { deliverData } from "/runtime/host/data.js";
import { whenApplicationPresented } from "/runtime/state/semantic-state.js";

/** Delivers the accepted data, and settles once the page stands presented. */
export const notifyDataSubscribers = () => {
  deliverData();
  return whenApplicationPresented();
};
