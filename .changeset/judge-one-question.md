---
"kerpeten": minor
---

The judge now has one job: to put its labels on a finding (judge prompt `v12`). The first label, `verdict`, says whether the defect is real: verified (the code shows the failure), refuted (the code rules it out) or unverified (the code decides neither). The other labels say what kind of defect it is. The judge no longer tries to refute a finding first, no longer leans toward `unverified` on a tie, and no longer stops after one lookup: it searches the repository as much as the finding needs. Every finding gets the same check.
