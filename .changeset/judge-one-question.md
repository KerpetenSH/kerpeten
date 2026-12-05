---
"kerpeten": minor
---

The judge now asks one question of every finding, whether the defect is real, and then says what kind of defect it is. The new judge prompt (v9) no longer tells the judge to try to refute a finding first, and no longer leans toward `unverified` on a tie: `verdict` is the first label and reads as verified (the code shows the failure), refuted (the code rules it out) or unverified (the code decides neither). The judge follows a claim to the caller or the guard that decides it instead of stopping after one lookup.

The reviewer prompt (v10) no longer writes into a finding what it did not check. A finding says nothing about how sure the reviewer is, so the judge gives every finding the same check.
