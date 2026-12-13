export type RedactionResult = {
  text: string;
  count: number;
  types: string[];
};

type Rule = {
  type: string;
  pattern: RegExp;
  replace: (match: string, ...groups: string[]) => string;
};

const RULES: Rule[] = [
  {
    type: "PRIVATE_KEY",
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replace: () => "[REDACTED:PRIVATE_KEY]",
  },
  {
    type: "ANTHROPIC_KEY",
    pattern: /\bsk-ant-[A-Za-z0-9_-]{16,}\b/g,
    replace: () => "[REDACTED:ANTHROPIC_KEY]",
  },
  {
    type: "OPENAI_KEY",
    pattern: /\bsk-(?:proj-|svcacct-|live-|test-)?[A-Za-z0-9_-]{20,}\b/g,
    replace: () => "[REDACTED:OPENAI_KEY]",
  },
  {
    type: "GOOGLE_API_KEY",
    pattern: /\bAIza[0-9A-Za-z_-]{31,45}\b/g,
    replace: () => "[REDACTED:GOOGLE_API_KEY]",
  },
  {
    type: "GITHUB_TOKEN",
    pattern: /\b(?:(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{24,}|github_pat_[A-Za-z0-9_]{30,})\b/g,
    replace: () => "[REDACTED:GITHUB_TOKEN]",
  },
  {
    type: "SLACK_TOKEN",
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{16,}\b/g,
    replace: () => "[REDACTED:SLACK_TOKEN]",
  },
  {
    type: "AWS_ACCESS_KEY",
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    replace: () => "[REDACTED:AWS_ACCESS_KEY]",
  },
  {
    type: "STRIPE_KEY",
    pattern: /\b(?:sk|rk)_(?:live|test)_[0-9a-zA-Z]{16,}\b/g,
    replace: () => "[REDACTED:STRIPE_KEY]",
  },
  {
    type: "JWT",
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    replace: () => "[REDACTED:JWT]",
  },
  {
    type: "DB_PASSWORD",
    pattern: /\b((?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|rediss|amqp):\/\/[^:\s/@]+:)(?!\[REDACTED)([^@\s"']+)(@)/gi,
    replace: (_m, prefix, _secret, at) => `${prefix}[REDACTED:DB_PASSWORD]${at}`,
  },
  {
    type: "BEARER_TOKEN",
    pattern: /(\bAuthorization\s*[:=]\s*Bearer\s+)(?!\[REDACTED)([A-Za-z0-9._~+/-]{16,})/gi,
    replace: (_m, prefix) => `${prefix}[REDACTED:BEARER_TOKEN]`,
  },
  {
    type: "ENV_SECRET",
    pattern:
      /(\b[A-Z0-9_]*(?:API_KEY|SECRET|SECRET_KEY|ACCESS_TOKEN|AUTH_TOKEN|PRIVATE_KEY|PASSWORD|PASSWD|CLIENT_SECRET)\s*=\s*)(["']?)(?!\[REDACTED)([^\s"'#]{8,})\2/g,
    replace: (_m, prefix, quote) => `${prefix}${quote}[REDACTED:ENV_SECRET]${quote}`,
  },
];

export function redactSecrets(input: string): RedactionResult {
  let current = input;
  let count = 0;
  const typesSet = new Set<string>();

  for (const rule of RULES) {
    current = current.replace(rule.pattern, (...args) => {
      const match = args[0] as string;
      const groups = args.slice(1, -2) as string[];
      count++;
      typesSet.add(rule.type);
      return rule.replace(match, ...groups);
    });
  }

  return {
    text: current,
    count,
    types: [...typesSet],
  };
}
