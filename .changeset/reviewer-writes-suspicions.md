---
"kerpeten": minor
---

The reviewer now has one job: to find defects and write down every one it suspects (reviewer prompt `v12`). Until now it checked each candidate itself and left out what it could not confirm, so it did the work of the judge and a defect it was not sure of was never seen. It no longer confirms a finding, no longer takes one back because it came to doubt it, and follows a trail in the code as far as it can show a new defect. A finding says nothing about how sure the reviewer is. A review can give more findings than before, and more of them can be ones that the judge refutes. The reviewer prompt no longer speaks of the judge, and the judge prompt no longer speaks of the reviewer: each is told only its own job.
