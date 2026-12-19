// Opens a page the way a visitor does: the item itself when it is visible, otherwise through Menu (phone) or More. No DOM click().
export async function visit(page, tab) {
  const item = page.locator(`#nav button[data-tab=${tab}]`);
  if (!(await item.isVisible())) { const menu = page.locator('#menu-btn'); await (await menu.isVisible() ? menu : page.locator('#more-btn')).click(); }
  await item.click({ timeout: 5000 });
}
