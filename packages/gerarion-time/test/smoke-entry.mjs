// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 verared contributors
// Entrada de smoke para Node y Deno (sin imports node:*).
import { runSmoke } from "./smoke-runtime.mjs";
import * as api from "../dist/index.js";

const result = await runSmoke(api);
console.log(`smoke OK: ${result.verdict} + anchored — ${result.reason}`);
