// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

// @vitest-environment node

import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

import { expect, onTestFinished, test } from "vite-plus/test";

import config from "../playwright.config.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

test("the browser suites reach the server they start, whatever PORT holds", async () => {
  const { webServer } = config;
  if (!webServer || Array.isArray(webServer)) throw new Error("one server is expected");
  // Given a port or a url, Playwright goes by whatever answers there, its own server or not.
  expect(webServer).not.toHaveProperty("port");
  expect(webServer).not.toHaveProperty("url");

  const [, ...args] = webServer.command.split(" ");
  const server = spawn(process.execPath, args, {
    cwd: root,
    env: { ...process.env, PORT: "1" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exited = once(server, "exit");
  // Not a `finally`, which a test that times out never reaches: a server left behind holds the
  // inherited stderr, and the run does not end.
  onTestFinished(async () => {
    server.kill();
    await exited;
  });

  // The server prints one line, once it listens. Nothing to read means it never did.
  let printed = "";
  for await (const chunk of server.stdout) {
    printed = String(chunk);
    break;
  }
  const port = webServer.wait?.stdout?.exec(printed)?.groups?.react_ui_test_port;
  expect(port, `the port in what the server printed: "${printed}"`).toBeDefined();
  const { status } = await fetch(`http://127.0.0.1:${port}/no-such-file`);
  expect(status).toBe(404);
});
