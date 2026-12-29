// Match the server's password.go ValidatePassword bounds and Unicode code-point count.
// Existing login credentials are not subject to new-password validation.
const minNewPasswordLength = 8;
const maxNewPasswordLength = 1024;

export function isNewPasswordLengthValid(password: string): boolean {
  const length = Array.from(password).length;
  return length >= minNewPasswordLength && length <= maxNewPasswordLength;
}
