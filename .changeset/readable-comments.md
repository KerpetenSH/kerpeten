---
"kerpeten": patch
---

The fixed texts of a comment are now English for every comment language. `comment_language` still decides the language the models write the findings in.

Review comments are easier to read. A line comment starts with the priority and the category, each with its badge (🔴 P0, 🟠 P1, 🟡 P2, ⚪ P3; 🐛 Bug, 🔒 Security and so on), then the title, the problem and, after a rule, the fix under its own heading; the thumbs-down note is small and comes last. In the summary comment each finding has its priority in its heading, its place and category on the next line, and a rule between it and the next one.
