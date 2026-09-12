import "./main.mjs";
import "./style.css";

globalThis.loadBuildFixture = async () => (await import("./lazy.mjs")).message;
