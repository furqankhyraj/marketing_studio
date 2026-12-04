// The only thing that touches both the internet and the browser's closed network: it passes Studio's requests in to the
// browser, and the browser's page loads out through the gate. It never looks at page content.
import net from "node:net";
import { startGate } from "./gate.mjs";

await startGate({ host: "0.0.0.0", port: 4401 });
net
  .createServer((studio) => {
    const browser = net.connect(4400, process.env.BROWSER_HOST || "browser");
    for (const [a, b] of [[studio, browser], [browser, studio]]) a.on("error", () => b.destroy()).on("close", () => b.destroy());
    studio.pipe(browser).pipe(studio);
  })
  .listen(4400, "0.0.0.0", () => console.log("Door open on port 4400"));
