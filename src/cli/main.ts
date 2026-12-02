#!/usr/bin/env bun
import { runKerpeten } from "../app/app-utils.ts";

if (import.meta.main) {
  const io = {
    out: (line: string) => process.stdout.write(`${line}\n`),
    err: (line: string) => process.stderr.write(`${line}\n`),
  };

  process.exit(await runKerpeten({ io, env: process.env }, process.argv.slice(2)));
}
