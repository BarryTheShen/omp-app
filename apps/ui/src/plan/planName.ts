/** The plan's name as omp gives it to the chat: "fix-the-login" reads "Fix the login". */
export const planName = (title: string): string => {
  const words = title.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
