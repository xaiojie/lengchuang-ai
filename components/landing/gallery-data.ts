export type ShowcaseCase = {
  id: string;
  title: string;
  category: string;
  summary: string;
  prompt: string;
  image: string;
};

export const showcaseCases: ShowcaseCase[] = [
  {
    id: "headphones",
    title: "声形耳机配置器",
    category: "电商",
    summary: "挑选耳机的外壳材质、耳罩和线材，在同一张预览图里比较搭配，把喜欢的组合存为自己的方案。",
    prompt: "做一个叫「声形」的耳机配置器。左侧放大图预览，右侧可以选外壳颜色、耳罩材质和线材。选择后立即更新预览与价格，并支持保存、对比和分享配置。整体采用黑白工业设计风格。",
    image: "/showcase/headphones.webp",
  },
  {
    id: "verdant",
    title: "青序创意工作室",
    category: "品牌网站",
    summary: "用一张植物特写打开工作室的作品集，按品牌、影像和空间项目浏览设计过程，找到合作入口。",
    prompt: "为「青序创意工作室」做一个深绿色的品牌网站。首页用植物微距照片，设置品牌设计、影像和空间三个作品分类。每个项目都能展开过程图和设计说明，并提供联系表单。",
    image: "/showcase/verdant.webp",
  },
  {
    id: "storyboard",
    title: "夜航分镜工作台",
    category: "影像创作",
    summary: "把故事拆成场景和镜头，在一张分镜表里整理画面、景别、时长与拍摄备注，方便拍摄前逐镜核对。",
    prompt: "做一个深色的电影分镜工作台「夜航」。左边列出场景，中间用图卡展示镜头，右边编辑镜头描述、景别和时长。支持调整镜头顺序，把分镜表导出为拍摄清单。",
    image: "/showcase/storyboard.webp",
  },
  {
    id: "editorial",
    title: "拾页选题与排期",
    category: "内容运营",
    summary: "把散落的选题收进同一张表，按栏目、负责人和发布时间筛选，从灵感到交稿都能跟进。",
    prompt: "做一个编辑部用的选题排期工具「拾页」。按标题、栏目、负责人、状态和截稿日期显示选题，支持搜索和筛选，并能添加、修改、按月历查看。用白色背景和浅紫色作为强调色。",
    image: "/showcase/editorial.webp",
  },
  {
    id: "audio",
    title: "回声播客素材库",
    category: "自媒体",
    summary: "按节目归集录音，给波形上的精彩片段加标记，记录剪辑备注，回头查找某一段访谈也很方便。",
    prompt: "做一个播客录音整理工具「回声」。首页有搜索和波形播放器，能按时间点给录音添加片段标题、文字备注和标签。支持按节目筛选，由素材片段生成一期节目的时间线。",
    image: "/showcase/audio.webp",
  },
  {
    id: "field-cards",
    title: "山海灵鉴集卡图册",
    category: "互动游戏",
    summary: "翻开山林与水泽中的生灵卡片，阅读它们的图鉴故事，按栖息地整理收藏，慢慢补全手中的图册。",
    prompt: "做一个叫「山海灵鉴」的东方自然主题集卡游戏。使用墨黑和古金色版画，提供抽取、翻面看故事、按栖息地筛选和图鉴收藏功能。先做鹭、鹿、鲤等原创生灵卡片。",
    image: "/showcase/field-cards.webp",
  },
  {
    id: "weather",
    title: "栖云气象观测台",
    category: "数据工具",
    summary: "在一个看板里查看不同观测点的温度、湿度和风向曲线，切换日期，把需要的观测记录导出。",
    prompt: "为气象爱好者做一个深蓝色的观测看板「栖云」。左侧选择观测站和日期，中间绘制温度与湿度曲线，底部列每小时记录。先用可辨认的演示数据，并支持导出 CSV。",
    image: "/showcase/weather.webp",
  },
  {
    id: "coffee",
    title: "小屿咖啡会员小店",
    category: "零售",
    summary: "让客人在手机上翻豆单、挑冲煮方式、预约自取，也能在自己的会员卡里查看积分和兑换记录。",
    prompt: "为独立咖啡店做一个适合手机的「小屿咖啡」会员小店。首页展示本周手冲和咖啡豆，支持选择研磨度、预约自取，并能在会员中心看到积分和兑换记录。视觉用奶油白和咖啡棕。",
    image: "/showcase/coffee.webp",
  },
  {
    id: "atlas",
    title: "小小城镇学习地图",
    category: "教育",
    summary: "沿着小镇地图走进图书馆、温室和天文台，用每个地点的一道小任务，带孩子认识身边的科学。",
    prompt: "做一个给孩子用的自然科学学习地图「小小城镇」。在浅色插画地图上放置图书馆、温室、天文台等可以点击的建筑。每处有知识卡和一个小任务，完成后在地图记录进度。",
    image: "/showcase/atlas.webp",
  },
  {
    id: "trails",
    title: "山野徒步手记",
    category: "旅行",
    summary: "用路线图、海拔和沿途照片记录行程，把每一次上山的准备和回来后的笔记放在一起。",
    prompt: "做一个「山野徒步手记」旅行网站。用山脉风景和路线列表展示徒步地点，每条路线列出距离、海拔、难度和装备清单，支持收藏以及填写自己的行走笔记。",
    image: "/showcase/trails.webp",
  },
  {
    id: "print",
    title: "着陆印务海报商店",
    category: "设计商店",
    summary: "把独立创作的印刷品排成一面海报墙，点开查看纸张和尺幅，也能按颜色和系列寻找作品。",
    prompt: "为独立印刷工作室做一家「着陆印务」海报商店。首页用印刷海报组成作品墙，可以按系列和颜色筛选。每件作品展示尺寸、纸张、印刷工艺和订购入口。",
    image: "/showcase/print.webp",
  },
  {
    id: "festival",
    title: "间奏周末演出表",
    category: "活动",
    summary: "按舞台或日期查找演出，把喜欢的场次加入自己的日程，再把周末计划分享给同行的朋友。",
    prompt: "做一个独立音乐活动的「间奏周末演出表」。按两天、三个舞台展示演出时间和阵容，允许收藏场次、查看冲突和分享个人日程。页面用靛蓝、荧光黄和大小错落的海报字体。",
    image: "/showcase/festival.webp",
  },
];
