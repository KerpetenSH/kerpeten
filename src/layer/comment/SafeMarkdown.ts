/**
 * The constants of `safeBlock`, `safeLine` and `safeCode`, which make text a model wrote safe inside a comment, so the
 * fixed text stays readable and the hidden marker stays hidden.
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
