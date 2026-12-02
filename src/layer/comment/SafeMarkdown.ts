/**
 * The constants of `safeBlock`, `safeLine` and `safeCode` in `comment-utils.ts`. Those functions make text a model
 * wrote safe to stand inside a comment, so that the text after it stays what it is: the fixed text
 * stays readable and the hidden marker stays hidden. It changes as little as it can:
 *
 * - Outside code, a `<` that could start HTML gets a backslash before it. Markdown shows `\<` as `<`, so the text reads
 *   the same, but no tag, no HTML comment and no HTML block can start: an open `<!--` or `<details>` cannot swallow
 *   what follows, and a marker a model wrote is shown as text. A `<` before a space and a plain `<https://...>` link
 *   stay as they are.
 * - Outside code, text that would act on the platform is put into a code span, so it is shown as written and does
 *   nothing: a mention of a user or a team (`@name`, `@org/team`), which would notify them from the account the
 *   comment is sent from, and a reference to an issue or a pull request (`#12`, `owner/repo#12`, `owner#12`,
 *   `GH-12`), which would link it and leave a note there. So is what GitLab reads as a reference: a merge request
 *   (`!12`, `group/project!12`), an epic (`&12`, `group&12`), the short form `GL-12`, the forms in brackets
 *   (`[issue:12]`, `[work_item:12]`, `[epic:12]`), a label (`~bug`, `~"to do"`), a milestone (`%v1.0`, `%"next one"`)
 *   and a snippet (`$12`). The rules are the same on every platform: the text does not know where it is sent.
 *   Struck text, `~~old~~`, stays struck when it is plain enough to be struck for sure, and its text is treated like
 *   any other; a `~~` that strikes nothing for sure is text, and a name after it is a label. An image,
 *   `![alt](address)`, stays an image. A
 *   backslash before the character such text starts with is dropped, because a platform looks for it in the text as
 *   it is shown. A backslash right before a reference that starts with a letter or a digit is shown and gets a second
 *   one, so it cannot escape the backtick of the code span. A character reference that stands for `@` or `#`, such as
 *   `&#64;`, gets a backslash, so it is shown as written and makes neither; any other character reference, such as
 *   `&#65;`, stays whole, so its number is not taken for an issue. The address of a link that holds such text is cut
 *   by the code span, and the link is then shown as text. Two code spans cannot touch, because their backticks would
 *   be read as one mark: where such a code span would touch another, a zero-width space stands between the two.
 * - A line of a text of one or more lines that starts with `/` and a letter, after spaces or at once, has that word
 *   put into a code span, up to its first space: GitLab runs such a line as a quick action, with the rights of the
 *   account the comment is sent from, and it runs none that starts with a code span. So `/close` cannot close the
 *   merge request, and a path such as `/usr/bin` at the start of a line is shown as one code span. After the mark of
 *   a quote or of a list the line starts with that mark and nothing runs, so such a `/` stays.
 * - Code stays as it is: a fenced code block, and a code span that opens and closes on one line. So `Array<string>` in
 *   backticks and a `<div>` in a code block read as written, and so does an `@name` or a `#12` there.
 * - In a text that may hold a table a code span ends where its cell ends. A row of a table is cut into its cells at
 *   every `|` before its code spans are read, so backticks in two cells make no code span there, and what stands
 *   between them would act. Such backticks get a backslash, and the text between them is treated as text. A `|`
 *   right after a backslash that no other backslash escapes ends no cell, so a span with `\|` in it stays whole. A
 *   text may hold a table when one of its lines could be the row under the head of a table with two or more columns:
 *   a line with a `|` and a `-` that holds nothing else but `:`, spaces and the marks of a quote or a list. In any
 *   other text a code span keeps its `|`.
 * - A fenced code block that is left open is closed, so the text after it is not shown as code.
 * - Text for a place inside a line is safe at its two ends, because the program writes its own marks right before and
 *   after it, such as the `**` around a title. A backslash that ends it gets a second one, so it shows as a backslash
 *   and escapes nothing of what follows. A `*` that starts or ends it gets a backslash, so it cannot join the marks
 *   around it, and so does a `#` that ends it, which would be taken for the closing of a heading and not shown.
 *
 * To be sure where code is, it makes the text say so in one way only. A fence that is indented moves to the start of
 * its line, with the lines of its block, so every fence it knows is one of the top level and ends only at its closing
 * fence; whether a line closes a block is decided on the line as it is written out. A backtick that closes no code
 * span on its line gets a backslash, so it cannot open a span that ends on a later line. Code it does not know for
 * sure is treated as text, which is the safe side: in an indented code block a backslash shows, and a fence behind a
 * quote or a list marker on its line is shown as text.
 */
export class SafeMarkdown {
  public static readonly OPENING_FENCE = /^([ \t]*)(`{3,}|~{3,})([\s\S]*)$/;

  public static readonly AUTOLINK = /^<https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+>/;

  public static readonly PUNCTUATION = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";

  public static readonly BACKTICKS = /`+/g;

  public static readonly JOINS_BEFORE = "*";

  public static readonly JOINS_AFTER = "*#";

  public static readonly BETWEEN_SPANS = "\u200b";

  public static readonly CELL_END = "|";

  public static readonly UNDER_TABLE_HEAD = /^(?=.*\|)(?=.*-)[\s|:\->*+0-9.)]*$/;

  public static readonly NAME_MARKS = "_./-";

  public static readonly DIGIT_0 = 0x30;

  public static readonly DIGIT_9 = 0x39;

  public static readonly UPPER_A = 0x41;

  public static readonly UPPER_Z = 0x5a;

  public static readonly LOWER_A = 0x61;

  public static readonly LOWER_Z = 0x7a;

  public static readonly MENTION = /@[A-Za-z0-9](?:[A-Za-z0-9_./-]*[A-Za-z0-9])?/y;

  public static readonly ISSUE = /#[0-9](?:[A-Za-z0-9_]*[A-Za-z0-9])?/y;

  public static readonly NAMED_ISSUE =
    /[A-Za-z0-9][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_.-]+)?#[0-9](?:[A-Za-z0-9_]*[A-Za-z0-9])?/y;

  public static readonly SHORT_ISSUE = /G[HL]-[0-9]+/iy;

  public static readonly NAMED_NUMBER = /[A-Za-z0-9][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_.-]+)*[!&][0-9]+/y;

  public static readonly MERGE_REQUEST = /![0-9]+/y;

  public static readonly EPIC = /&[0-9]+/y;

  public static readonly SNIPPET = /\$[0-9]+/y;

  public static readonly LABEL = /~(?:"[^"`|]+"|[A-Za-z0-9_](?:[A-Za-z0-9_.?&-]*[A-Za-z0-9_])?)/y;

  public static readonly MILESTONE = /%(?:"[^"`|]+"|[A-Za-z0-9_](?:[A-Za-z0-9_.-]*[A-Za-z0-9_])?)/y;

  public static readonly BRACKETED = /\[(?:issue|work_item|epic):[^\]`|]*\]/iy;

  public static readonly STRUCK = /~~([A-Za-z0-9](?:[^~`*_[\]\\<>|]*[A-Za-z0-9])?)~~(?!~)/y;

  public static readonly ACTING_STARTS = "@#!&$~%[";

  public static readonly QUICK_ACTION = /\/[A-Za-z_][^\s`|]*/y;

  public static readonly INDENT = /[ \t]*/y;

  public static readonly STRUCK_MARKS = 4;

  public static readonly ACTING_REFERENCE = /&(?:#0*(?:64|35);|#[xX]0*(?:40|23);|commat;|num;)/y;

  public static readonly DECIMAL_REFERENCE = /&#[0-9]{1,7};/y;
}
