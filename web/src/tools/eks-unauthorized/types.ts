// Shared shapes for the EKS Unauthorized fixer. Facts: docs/eks-auth-facts.md.
// Fact IDs are written without brackets, for example "E2".

export interface Step {
  text: string;
  facts: string[];
  inferred?: boolean;
}

export type Severity = "error" | "warning" | "info";

export interface Finding {
  severity: Severity;
  title: string;
  message: string;
  facts: string[];
  inferred?: boolean;
}

/** A line the tool could not read. It is reported, never guessed. */
export interface Problem {
  line?: number;
  text?: string;
  reason: string;
}
