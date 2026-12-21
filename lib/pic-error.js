// 手机里一张图没画出来时，格子里写的那句话（v28-U5，12-21）。
//
// 原来格子里直接摆画图插件抛出来的错，常见的是"ComfyUI /prompt 400: {"error": {"type": ...一长串 JSON"，
// 用户看不出是怎么回事、该怎么办。这里把常见的几种换成一句人话，原文留给控制台和格子的 title。
// 不碰界面和状态，node 能单独跑。

/**
 * @param {unknown} reason 抛出来的错（Error 或字符串）
 * @returns {string} 给人看的一句话
 */
export function picErrorText(reason) {
    const raw = String(reason?.message || reason || '').trim();
    if (!raw) return '原因不明';
    // 画图插件自己写好的中文提示（黑图、少了节点、画了二十分钟……）原样用
    if (/[一-鿿]/.test(raw) && !/[{}]/.test(raw)) return raw.slice(0, 120);
    if (/Failed to fetch|NetworkError|Load failed|ECONNREFUSED|ERR_CONNECTION|fetch failed/i.test(raw)) {
        return '连不上电脑上的 ComfyUI：看看电脑上的画图服务开着没有、手机和电脑在不在一个网里';
    }
    if (/value_not_in_list|not in list|ckpt_name|unet_name|lora_name|clip_name/i.test(raw)) {
        return '电脑上的 ComfyUI 少了这个模型要用的文件（模型或 LoRA）。换一个画图模型再画，或者在电脑上把文件补上';
    }
    if (/\/prompt 4\d\d|prompt_outputs_failed_validation|invalid prompt/i.test(raw)) {
        return 'ComfyUI 不收这张图的画法（这个画图模型对不上）。可以换一个画图模型再画';
    }
    if (/out of memory|OOM|CUDA error|allocate/i.test(raw)) return '电脑的显存不够了，画到一半停了。等一会儿再画，或者换个小一点的模型';
    if (/generation error/i.test(raw)) return 'ComfyUI 画到一半出错了。再试一次；连着出错就把电脑上的 ComfyUI 重开';
    if (/timed out|timeout/i.test(raw)) return '画了很久没出来（电脑上可能排着很多张）。等一会儿再试';
    if (/Unknown model/i.test(raw)) return '画图插件里没有这个模型。到设置里换一个画图模型';
    if (/Invalid pic tag/i.test(raw)) return '这张图没写画面（聊天模型漏写了图片的 tag）。可以重新生成这条回复';
    if (/no image/i.test(raw)) return 'ComfyUI 没交回图来。再试一次';
    return raw.slice(0, 120);
}
