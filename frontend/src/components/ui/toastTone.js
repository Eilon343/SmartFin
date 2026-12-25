/** Marks a toast message as a failure: red, announced at once, and kept until dismissed. */
export const errorToast = (text) => ({ text, tone: 'error' });
