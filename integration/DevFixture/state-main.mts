import { runStateCases } from "./state-cases.mjs";
declare global {
  var runDevelopmentStateCases: () => ReturnType<typeof runStateCases>;
}

globalThis.runDevelopmentStateCases = () => runStateCases(document.getElementById("state"), document.getElementById("status"));
