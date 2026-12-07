// Whether a file satisfies an <input accept> string such as '.zip,.asset' or 'image/*', which
// the browser only enforces in its own file picker and not for dropped files
export const matchesAccept = (file: File, accept: string): boolean => {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return accept
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .some((entry) => {
      if (entry === '' || entry === '*' || entry === '*/*') {
        return true;
      }
      if (entry.startsWith('.')) {
        return name.endsWith(entry);
      }
      if (entry.endsWith('/*')) {
        return type.startsWith(entry.slice(0, -1));
      }
      return type === entry;
    });
};
