/** "ur" when the text has any Arabic-script letters (Urdu or Arabic), else "en". */
export function detectLang(text: string | undefined): "ur" | "en" {
  return /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/.test(text ?? "") ? "ur" : "en";
}
