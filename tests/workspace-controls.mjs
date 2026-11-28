export function modelPicker(page, label) {
  return page.getByRole("combobox", { name: label, exact: true }).and(page.locator("button"));
}

export async function chooseModel(page, label, code) {
  await modelPicker(page, label).click();
  await page.getByRole("listbox", { name: label }).locator('[role="option"][data-value="' + code + '"]').click();
}

export async function openTool(page, name) {
  const entry = page.getByRole("navigation", { name: "项目面板" }).getByRole("button", { name, exact: true });
  if (await entry.getAttribute("aria-expanded") !== "true") await entry.click();
}
