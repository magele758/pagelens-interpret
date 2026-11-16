export async function openDubFolder(status) {
  const downloads = chrome.downloads;
  const [prior] = await downloads.search({ filenameRegex: "[/\\\\]PageLens[/\\\\].*\\.wav$", exists: true, state: "complete", limit: 1 });
  if (prior) {
    await downloads.show(prior.id);
  } else {
    await downloads.showDefaultFolder();
    status.textContent = "暂无已保存的配音，已打开下载目录";
  }
}
