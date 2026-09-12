import { runStateCases } from "./state-cases.mjs";
globalThis.runDevelopmentStateCases = () => runStateCases(document.getElementById("state"), document.getElementById("status"));
