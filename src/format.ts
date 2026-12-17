import { BaseFormatConverter, parseMarkdown, toPlainText } from "chat";
import type { Root } from "mdast";

/** iMessage, SMS, WhatsApp and RCS carry plain text, so formatting is flattened. */
export class MyCrmSimFormatConverter extends BaseFormatConverter {
  fromAst(ast: Root): string {
    return toPlainText(ast);
  }
  toAst(platformText: string): Root {
    return parseMarkdown(platformText);
  }
}
