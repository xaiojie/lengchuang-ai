// Used by the Next.js runtime and both maintenance commands.
export function mysqlOptions() {
  const uri = process.env.DATABASE_URL;
  const url = uri && URL.canParse(uri) ? new URL(uri) : null;
  if (url?.protocol !== "mysql:" || !url.hostname || url.pathname.length < 2) {
    throw new Error("请将 DATABASE_URL 设置为包含数据库名的 MySQL 连接地址。");
  }
  return {
    uri,
    charset: "utf8mb4_bin",
    timezone: "Z",
    flags: ["-FOUND_ROWS"],
    supportBigNumbers: true,
    decimalNumbers: true,
    multipleStatements: false,
  };
}
