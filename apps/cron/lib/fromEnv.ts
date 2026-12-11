// An environment variable, or the fallback when it isn't set
export const fromEnv = (name: string, fallback = ""): string => process.env[name] ?? fallback;

// A required environment variable. When it is unset or empty its name is added to `missing`, so a stack can report every
// absent variable at once instead of deploying Lambdas that fail on every invocation.
export const requireEnv = (name: string, missing: string[]): string => {
  const value = process.env[name];

  if (!value) {
    missing.push(name);
    return "";
  }

  return value;
};
