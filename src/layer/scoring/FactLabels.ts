import type { Finding } from "../../api/types/api.generated.ts";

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

  public static readonly TRIGGERS = ["normal", "unusual", "extreme", "unknown", "n/a"] as const;

  public static readonly FIX_EFFORTS = ["easy", "hard", "n/a"] as const;

  public static readonly VERDICTS = ["verified", "unverified", "refuted"] as const satisfies readonly NonNullable<
    Finding["verdict"]
  >[];

  public static readonly ORIGINS = ["introduced", "worsened", "pre_existing", "unknown"] as const;

  public static readonly PRIORITIES = ["P0", "P1", "P2", "P3"] as const;
}
