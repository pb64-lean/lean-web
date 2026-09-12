import { fileURLToPath } from "node:url";
import { fullStackTests } from "../FullStackFixture/suite.mjs";

fullStackTests({ name: "Node", command: fileURLToPath(new URL("bundle.sh", import.meta.url)),
  clientSource: new URL("../FullStackFixture/client", import.meta.url) });
