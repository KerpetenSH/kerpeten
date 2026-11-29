import type { Finding } from "../../api/types/api.generated.ts";

/**
 * The values of the labels of a judged finding. The judge marks facts: what goes wrong (`IMPACTS`, from the heaviest
 * to the lightest), under which conditions (`TRIGGERS`), how big the fix is (`FIX_EFFORTS`), what the code shows
 * (`VERDICTS`) and whether the change brought the defect (`ORIGINS`). `PRIORITIES` are derived from those facts by
 * the scorer, never given by the judge. The lists are the harness's own; only the verdicts are also those of the
 * backend contract.
 */
export class FactLabels {
  public static readonly IMPACTS = [
    "security_vuln",
    "data_loss",
    "broken_core",
    "broken",
    "security_hardening",
    "degraded",
    "cosmetic",
  ] as const;

  public static readonly TRIGGERS = ["normal", "unusual", "unknown", "n/a"] as const;

  public static readonly FIX_EFFORTS = ["easy", "hard", "n/a"] as const;

  public static readonly VERDICTS = ["verified", "unverified", "refuted"] as const satisfies readonly NonNullable<
    Finding["verdict"]
  >[];

  public static readonly ORIGINS = ["introduced", "pre_existing", "unknown"] as const;

  public static readonly PRIORITIES = ["P0", "P1", "P2", "P3"] as const;
}
