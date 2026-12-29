import { z } from "zod";
import { toolPath } from "../../../tools/schemas/tool-input-schema.ts";

export const readKnownInput = z.strictObject({ file: toolPath });
