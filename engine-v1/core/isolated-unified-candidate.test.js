import test from "node:test";
import assert from "node:assert/strict";
import {persistUnifiedIsolatedCandidate} from "./isolated-unified-candidate.js";
test("unified assembly defaults to denied without exact successful verification",()=>{
 assert.throws(()=>persistUnifiedIsolatedCandidate({day:"2026-12-01",reportBytes:Buffer.from("{}"),outputDirectory:"/nonexistent/aiml-unified-test",verification:{ok:true}}),/verification_binding/);
});
