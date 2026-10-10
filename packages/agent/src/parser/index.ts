/**
 * Inquiry parser facade (port of crm_agent/llm.py InquiryParser): Claude when it is
 * enabled and pinned, the rule-based parser otherwise and whenever Claude fails.
 */
import type { Inquiry } from "@crm/contracts";
import { ClaudeInquiryParser, DEFAULT_LLM_MODEL, type Logger, type MessagesParseClient } from "./claude.js";
import { RuleBasedInquiryParser, type ParseOptions } from "./rules.js";

export * from "./claude.js";
export * from "./rules.js";

export interface InquiryParserOptions {
  useLlm?: boolean;
  model?: string;
  client?: MessagesParseClient;
  apiKeySha256?: string | null;
  apiKeyEnv?: string;
  logger?: Logger;
}

export class InquiryParser {
  readonly rules = new RuleBasedInquiryParser();
  readonly llm: ClaudeInquiryParser | null = null;
  private readonly logger: Logger;

  constructor(opts: InquiryParserOptions = {}) {
    this.logger = opts.logger ?? console;
    if (opts.useLlm) {
      try {
        this.llm = new ClaudeInquiryParser({
          model: opts.model ?? DEFAULT_LLM_MODEL,
          client: opts.client,
          apiKeySha256: opts.apiKeySha256,
          apiKeyEnv: opts.apiKeyEnv,
          logger: this.logger,
        });
      } catch (err) {
        // account not pinned / key mismatch
        this.logger.warn(`LLM inquiry parser unavailable (${(err as Error).message}); using rule-based parser`);
      }
    }
  }

  async parse(text: string, customerId: string, opts: ParseOptions = {}): Promise<Inquiry> {
    if (this.llm) {
      try {
        return await this.llm.parse(text, customerId, opts);
      } catch (err) {
        // network / refusal / schema problems -> deterministic fallback
        this.logger.warn(`LLM inquiry parsing failed (${(err as Error).message}); falling back to rules`);
      }
    }
    return this.rules.parse(text, customerId, opts);
  }
}
