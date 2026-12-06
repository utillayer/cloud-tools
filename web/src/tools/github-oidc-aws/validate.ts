// Input validation for the GitHub OIDC tool. Pure functions, no DOM.
// Each function returns an error message, or null when the value is fine.

export const hasWildcard = (value: string): boolean => /[*?]/.test(value);

export function validateAccountId(value: string): string | null {
  const v = value.trim();
  if (v === "") return "Enter your 12-digit AWS account ID.";
  if (!/^\d{12}$/.test(v)) return "An AWS account ID is exactly 12 digits.";
  return null;
}

// GitHub user and organization names: letters, digits and single hyphens,
// up to 39 characters, not starting or ending with a hyphen. `*` and `?`
// are accepted so people can write a pattern, which the tool then warns about.
export function validateOwner(value: string): string | null {
  const v = value.trim();
  if (v === "") return "Enter the user or organization that owns the repository.";
  if (hasWildcard(v)) {
    return /^[A-Za-z0-9*?-]{1,39}$/.test(v) ? null : "Owner names use letters, digits and hyphens.";
  }
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(v)) {
    return "Owner names use letters, digits and hyphens, and can't start or end with a hyphen.";
  }
  return null;
}

// Repository names: letters, digits, `.`, `_` and `-`, up to 100 characters.
export function validateRepo(value: string): string | null {
  const v = value.trim();
  if (v === "") return "Enter the repository name.";
  if (!/^[A-Za-z0-9._*?-]{1,100}$/.test(v)) {
    return "Repository names use letters, digits, dots, hyphens and underscores.";
  }
  if (v === "." || v === "..") return "That isn't a valid repository name.";
  return null;
}

export function validateNumericId(value: string, label: string): string | null {
  const v = value.trim();
  if (v === "") return null;
  if (!/^[1-9]\d{0,19}$/.test(v)) return `The ${label} is a number, like 123456.`;
  return null;
}

// IAM role names: up to 64 characters from letters, digits and +=,.@_-
export function validateRoleName(value: string): string | null {
  const v = value.trim();
  if (v === "") return "Enter a role name.";
  if (!/^[\w+=,.@-]{1,64}$/.test(v)) {
    return "Role names are up to 64 letters, digits or + = , . @ _ - characters.";
  }
  return null;
}

export function validateRegion(value: string): string | null {
  const v = value.trim();
  if (v === "") return "Enter the AWS region your workflow uses.";
  if (!/^[a-z]{2}(-[a-z]+)+-\d{1,2}$/.test(v)) return "Use a region code like us-east-1 or ap-south-1.";
  return null;
}

// Branch, tag and environment names end up inside the `sub` string. Keep the
// check loose: no whitespace at the ends, no line breaks, not empty.
export function validateRowName(value: string, kind: "branch" | "tag" | "environment"): string | null {
  if (value.trim() === "") {
    if (kind === "branch") return "Enter a branch name, or * for any branch.";
    if (kind === "tag") return "Enter a tag name or pattern, like v*.";
    return "Enter the environment name.";
  }
  if (/[\r\n\t]/.test(value)) return "Names can't contain line breaks or tabs.";
  if (value !== value.trim()) return "Remove the spaces at the start or end.";
  if (kind !== "environment" && /\s/.test(value)) return "Git branch and tag names can't contain spaces.";
  return null;
}
