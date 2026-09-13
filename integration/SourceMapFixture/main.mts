import { selectValue, panicDefault } from "./program.mjs";
const fixtureState = { selectValue, panicDefault };
declare global { var mappedExample: typeof fixtureState; }
globalThis.mappedExample = fixtureState;
