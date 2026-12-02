---
title: 在 Omnilight 里写 Markdown：提示框、仓库链接和播放器
slug: markdown-extensions
published: 2026-12-02
description: 同一段 Markdown，写进代码块就能看源码，写进正文就能看效果。用几个例子试试 Omnilight 的扩展语法。
category: 入门
tags: [Markdown, 写作]
draft: false
image: ""
---

写一篇操作笔记时，我经常想把容易漏掉的一步单独标出来，再附上项目地址或一段录屏。Omnilight 的 Markdown 渲染器给这几件事各留了一种简短的写法。

## 让录屏和音频直接在正文播放

在 `FILE` 模式里，可以把录屏和音频放在文章的 `index.md` 旁边。假设你在同一目录下建了 `media/`，里面有 `demo.mp4` 和 `intro.mp3`，正文可以这样引用它们：

```markdown
{% video "./media/demo.mp4" %}

{% audio "./media/intro.mp3" %}
```

每个指令单独占一段。构建时，博客会把引用的本地文件复制到这篇文章的资源目录，把两个指令分别渲染成带播放控件的视频和音频。如果文件已经托管在别处，引号里也可以直接写媒体文件的 HTTPS 地址。
