---
title: 这篇文章的标题是从哪里来的？
slug: frontmatter
published: 2026-12-02
description: 从这篇文章自己的文件头出发，看看 Omnilight 怎样生成标题、摘要、文章地址和归档。
category: 入门
tags: [Markdown, Frontmatter]
draft: false
image: ""
---

这篇文章介绍博客主题的`frontmatter`

```yaml
---
title: 这篇文章的标题是从哪里来的？
slug: frontmatter
published: 2026-12-02
description: 从这篇文章自己的文件头出发，看看 Omnilight 怎样生成标题、摘要、文章地址和归档。
category: 入门
tags: [Markdown, Frontmatter]
draft: false
image: ""
---
```

## 首页上的标题和摘要

在 Omnilight 的 `FILE` 模式里，每篇文章放在 `src/content/posts/` 下自己的目录里，文件名是 `index.md`。构建时，博客读取文件头，再把第二行 `---` 分隔线之后的 Markdown 渲染为正文。

`title` 同时出现在首页列表和文章页顶部，所以正文可以直接从第一段写起。`description` 是我专门写给首页读者的一句话。省略它时，博客会从正文提取摘要。要是第一段很长，或者开篇就是代码，我通常会自己写这句话。

## 改标题之后，链接还能用吗？

- 这篇文章的地址是 `/posts/frontmatter`，最后一段取自 `slug`。哪天把标题改成《我的 Markdown 文件头》，只要保留 `slug: frontmatter`，读者原来收藏的链接依然能打开。
- 对于带有 `abbrlink` 的旧文章，省略 `slug` 时会沿用 `abbrlink`。两个字段都省略时，博客使用文章所在目录的名字。手写 `slug` 时，可以用字母或数字开头，后面也可以加连字符或下划线。每篇公开文章都需要独立的地址，大小写差异也算重名。

## 同一篇文章，可以从哪里找到？

- 打开[分类页](/categories)，在「入门」下可以同时找到本文和《写下第一篇文章》。再打开[标签页](/tags)，选 `Markdown` 也能找到这两篇，选 `Frontmatter` 则能找到本文。`category` 填一个分类名，`tags` 可以用方括号列出多个标签。
- [归档](/archive)按 `published` 记录文章的发布时间。新写一篇要公开的文章，文件头只需要 `title` 和有效的 `published` 日期。想记下动笔和修订的时间，还可以分别填 `created` 和 `updated`，省略时两者都沿用发布日期。

## 从草稿到发布

- `draft`表示文章是否为草稿状态，如果是草稿状态，构建时不会构建它。
- `image: ./images/cover.jpg`。表示这篇博客的封面，跟`md`文件同目录即可。