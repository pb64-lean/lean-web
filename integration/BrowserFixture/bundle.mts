import "./main.mjs";
import "./style.css";

declare global {
  var loadBuildFixture: () => Promise<string>;
}

globalThis.loadBuildFixture = async () => (await import("./lazy.mjs")).message;
