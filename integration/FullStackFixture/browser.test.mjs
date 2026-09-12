import { fileURLToPath } from "node:url";
import { fullStackTests } from "./suite.mjs";

fullStackTests({ name: "native", command: fileURLToPath(new URL("server", import.meta.url)),
  clientSource: new URL("client", import.meta.url) });
