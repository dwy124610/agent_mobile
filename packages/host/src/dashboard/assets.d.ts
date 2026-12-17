// Bun loads the dashboard assets as UTF-8 text, including in the single-file CLI.
declare module '*dashboard/style.css' {
  const body: string;
  export default body;
}
declare module '*dashboard/app.js' {
  const body: string;
  export default body;
}
