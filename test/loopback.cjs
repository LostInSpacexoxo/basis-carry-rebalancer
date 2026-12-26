// Route the SDKs' Node transport to HTTP *after* signing and serialization.
const http = require("node:http");
const https = require("node:https");
const request = http.request;
for (const key of [
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
])
  delete process.env[key];
global.fetch =
  http.request =
  http.get =
  https.get =
    () => {
      throw new Error("External requests disabled");
    };
https.request = (opts, cb) => {
  if (!process.env.MOCK_PORT || !opts.path.startsWith("/"))
    throw new Error("Loopback only");
  return request(
    {
      hostname: "127.0.0.1",
      port: process.env.MOCK_PORT,
      path: opts.path,
      method: opts.method,
      headers: opts.headers,
    },
    cb,
  );
};
