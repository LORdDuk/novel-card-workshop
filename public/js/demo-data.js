/**
 * 隔离演示沙盒数据：《潮汐纪事 · 演示样本》
 * 与真实作品设定完全隔离，仅用于展示 7 类卡片、双面阵营、双轨时间线与 SVG 关系图谱能力
 */

export function createDemoSnapshot() {
  return {
    version: 2,
    projectName: '《潮汐纪事》演示沙盒',
    mode: 'demo-sandbox',
    updatedAt: '2026-12-03T00:00:00.000Z',
    databases: {},
    dictionary: {
      realms: ['现实·灰港', '镜渊夹层'],
      volumes: ['第一卷·雾钟声', '第二卷·潮底'],
      worldTracks: ['灰港现实线', '镜渊旧历线'],
      tabooWords: ['级别', '战力值', '突破境界']
    },
    cards: {
      camp: [
        {
          id: 'demo_camp_1',
          code: 'CAMP-1',
          title: '守灯同盟',
          stanceGoal: '维持潮汐灯塔封锁线，阻止雾蚀向内陆扩散，哪怕牺牲边缘港口。',
          conflictDirection: '与潮声革新派在「是否拆毁旧灯塔」上存在不可调和的路线冲突。',
          knowledgeOverview: '知道灯塔燃料正在枯竭，但普遍以为雾蚀只是自然灾害，不知幕后另有人为调拨。',
          activeRealms: ['现实·灰港'],
          maturity: '🟢 已锁定定稿',
          body: '## 同盟底线\n- 宁可封港十年，绝不私放未经核验的旧历船只。'
        },
        {
          id: 'demo_camp_2',
          code: 'CAMP-2',
          title: '潮声革新派',
          stanceGoal: '打破灯塔对海上航路与旧历文献的垄断，主动开启通往镜渊深层的航道。',
          conflictDirection: '正面挑战守灯同盟，同时对灰港商盟的骑墙态度极度不满。',
          knowledgeOverview: '掌握部分被官方销毁的旧历航海图，但内部对开启深层航道的后果意见分裂。',
          activeRealms: ['现实·灰港', '镜渊夹层'],
          maturity: '🟡 暂定草案',
          body: '## 核心宣言\n- “灯塔照亮的不是安全，而是牢笼的栅栏。”'
        },
        {
          id: 'demo_camp_3',
          code: 'CAMP-3',
          title: '镜渊斡旋会',
          stanceGoal: '在现实灰港与镜渊夹层之间倒卖记忆与时间差，确保两界处于可控的微妙失衡。',
          conflictDirection: '既防范守灯同盟清剿，又暗中利用革新派当探路石。',
          knowledgeOverview: '唯一同时知道两界时钟流速差的群体，但不知是谁最早锻造了潮汐铜铃。',
          activeRealms: ['现实·灰港', '镜渊夹层'],
          maturity: '🟠 存在未决依赖',
          body: '## 运作原则\n- 永远不亲自下场厮杀，只出售“信息差”。'
        }
      ],
      loc: [
        {
          id: 'demo_loc_1',
          code: 'LOC-1',
          title: '灰港城',
          realm: '现实·灰港',
          locType: '城邦/聚落',
          entryThreshold: '常人可居；但每逢大雾夜，未佩戴灰港铜牌者禁止靠近外堤。',
          narrativeRole: '第一卷主舞台，多方明暗势力交锋的商业港口。',
          maturity: '🟢 已锁定定稿',
          body: '终年弥漫咸湿海雾的半封闭港口。'
        },
        {
          id: 'demo_loc_2',
          code: 'LOC-2',
          title: '潮汐灯塔',
          realm: '现实·灰港',
          locType: '宗门/建筑',
          entryThreshold: '需灯塔司双人印信与抗雾披风方能登上三层以上旋转梯。',
          narrativeRole: '守灯同盟核心枢纽，也是触发两界钟声共鸣的物理锚点。',
          maturity: '🟢 已锁定定稿',
          body: '塔顶常年燃烧淡青色冷焰。'
        },
        {
          id: 'demo_loc_3',
          code: 'LOC-3',
          title: '旧历档案馆',
          realm: '现实·灰港',
          locType: '宗门/建筑',
          entryThreshold: '地下二层需要特许抄录令，且纸页带有轻微蚀忆毒性。',
          narrativeRole: '主角查证历史闭环与发现信息差的线索起点。',
          maturity: '🟡 暂定草案',
          body: '存放近三百年沉船日志与失效海图。'
        },
        {
          id: 'demo_loc_4',
          code: 'LOC-4',
          title: '镜渊夹层',
          realm: '镜渊夹层',
          locType: '夹层/过渡带',
          entryThreshold: '需听见错拍铜铃并在浓雾中主动闭眼跨步，普通船只无法驶入。',
          narrativeRole: '双轨时间线交汇的奇幻过渡空间，内部时钟流速极慢。',
          maturity: '🟠 存在未决依赖',
          body: '水面如镜，倒映着一百年前的灰港剪影。'
        }
      ],
      fac: [
        {
          id: 'demo_fac_1',
          code: 'FAC-1',
          title: '海防灯塔司',
          facType: '官方机构',
          tier: '一方重镇',
          campId: 'demo_camp_1',
          baseLocIds: ['demo_loc_2', 'demo_loc_1'],
          coreResources: '灯塔冷焰配额、港口检疫权、武装巡逻艇队。',
          publicImage: '守护灰港免受海雾侵蚀的秩序支柱。',
          hiddenAgenda: '司长正秘密挑选能够承受高浓度雾蚀的年轻灯手作为燃料替补。',
          maturity: '🟢 已锁定定稿',
          body: ''
        },
        {
          id: 'demo_fac_2',
          code: 'FAC-2',
          title: '无名潮声社',
          facType: '革新派系',
          tier: '跨界暗网',
          campId: 'demo_camp_2',
          baseLocIds: ['demo_loc_1'],
          coreResources: '地下印刷机、改装静音潜艇、旧历密码本。',
          publicImage: '在码头酒馆散播禁书与鼓动罢工的地下激进分子。',
          hiddenAgenda: '企图在十月大潮夜偷换灯塔核心透镜，强行把灰港拖入镜渊。',
          maturity: '🟡 暂定草案',
          body: ''
        },
        {
          id: 'demo_fac_3',
          code: 'FAC-3',
          title: '灰港商盟',
          facType: '商帮市井',
          tier: '地方行帮',
          campId: 'demo_camp_1',
          baseLocIds: ['demo_loc_1', 'demo_loc_3'],
          coreResources: '码头仓库、渔船补给线、档案馆资助人身份。',
          publicImage: '遵守灯塔法规、靠出海捕捞与贸易谋生的老牌商会。',
          hiddenAgenda: '暗中向两边同时出售物资，实则被斡旋会安插了高层线人。',
          maturity: '🟡 暂定草案',
          body: ''
        },
        {
          id: 'demo_fac_4',
          code: 'FAC-4',
          title: '镜渊摆渡人',
          facType: '隐秘组织',
          tier: '跨界暗网',
          campId: 'demo_camp_3',
          baseLocIds: ['demo_loc_4'],
          coreResources: '潮汐铜铃仿制品、跨界安全航标、遗忘沙漏。',
          publicImage: '港人口耳相传的都市怪谈，没人承认在白天见过他们。',
          hiddenAgenda: '正在寻找百年前遗落现实世界的那枚原始铜铃。',
          maturity: '🟠 存在未决依赖',
          body: ''
        }
      ],
      rule: [
        {
          id: 'demo_rule_1',
          code: 'RULE-1',
          title: '潮汐铜铃',
          category: '关键器物',
          locIds: ['demo_loc_4', 'demo_loc_2'],
          phenomenon: '摇响时能让方圆十丈的海雾瞬间凝结成固体台阶，并在水面映出旧历画面。',
          costAndLimit: '每次摇响都会抹除使用者最近三天的某一段私人记忆；雨水彻底淋湿铜舌时失效。',
          maturity: '🟢 已锁定定稿',
          body: ''
        },
        {
          id: 'demo_rule_2',
          code: 'RULE-2',
          title: '雾蚀定律',
          category: '世界规则',
          locIds: ['demo_loc_1', 'demo_loc_4'],
          phenomenon: '长期吸入浓雾者瞳孔会泛出灰白，耳边响起不存在的海浪声，体温持续下降。',
          costAndLimit: '无等级数值；完全依靠近冷焰光源或自身肺腑韧性硬扛，一旦听不清钟声就会迷失。',
          maturity: '🟡 暂定草案',
          body: ''
        },
        {
          id: 'demo_rule_3',
          code: 'RULE-3',
          title: '旧历残页',
          category: '线索文献',
          locIds: ['demo_loc_3'],
          phenomenon: '在常规灯光下空白无字，唯有贴近潮湿海风才会浮现水痕墨迹。',
          costAndLimit: '字迹只能维持半小时，之后整页纸会彻底碳化脆裂。',
          maturity: '💡 灵感孵化',
          body: ''
        }
      ],
      char: [
        {
          id: 'demo_char_1',
          code: 'CHAR-1',
          title: '林汐',
          alias: '见习修表匠 / 铃主',
          role: '主角',
          factionIds: ['demo_fac_3'],
          surfaceCampId: 'demo_camp_1',
          actualCampId: 'demo_camp_1',
          shiftTrigger: '',
          locIds: ['demo_loc_1', 'demo_loc_3'],
          ruleIds: ['demo_rule_1', 'demo_rule_3'],
          desireAndFear: '欲望：查明兄长失踪在旧历哪一天；恐惧：摇响铜铃后连兄长的脸也彻底忘记。',
          publicIdentity: '商盟资助的钟表店学徒，擅长修精密机械，看似胆小慎微。',
          hiddenTruth: '手握唯一真正的初代潮汐铜铃，且自身就是百年前旧历记录中的“无名记录者”。',
          privateScale: '体质普通，但对铃声频率有绝对耳感；雾蚀中比常人多撑一刻钟，代价是流鼻血与短期耳鸣。',
          maturity: '🟢 已锁定定稿',
          body: '## 人物弧光\n- 从回避真相的旁观修表匠，成长为亲手决定是否敲响大钟的人。'
        },
        {
          id: 'demo_char_2',
          code: 'CHAR-2',
          title: '周沉',
          alias: '三号塔守灯队长',
          role: '核心配角',
          factionIds: ['demo_fac_1'],
          surfaceCampId: 'demo_camp_1',
          actualCampId: 'demo_camp_2',
          shiftTrigger: '当灯塔司决定强制征召林汐作为“冷焰新芯”时，周沉将当场撕毁徽章倒戈。',
          locIds: ['demo_loc_2'],
          ruleIds: ['demo_rule_2'],
          desireAndFear: '欲望：救出被关在底层禁闭室的妹妹；恐惧：在彻底摊牌前暴露身份连累妹妹。',
          publicIdentity: '海防灯塔司铁面无私的巡夜队长，曾亲手查封三家码头报社。',
          hiddenTruth: '实为无名潮声社埋在灯塔司内部五年的关键暗桩“深水钟”。',
          privateScale: '可在外堤浓雾中往返两趟而呼吸不乱；右手已出现轻微雾蚀斑，必须每七天吞服特制冷膏。',
          maturity: '🟢 已锁定定稿',
          body: ''
        },
        {
          id: 'demo_char_3',
          code: 'CHAR-3',
          title: '白婆婆',
          alias: '旧历馆守门人 / 摆渡引路',
          role: '幕后推手',
          factionIds: ['demo_fac_3', 'demo_fac_4'],
          surfaceCampId: 'demo_camp_1',
          actualCampId: 'demo_camp_3',
          shiftTrigger: '只要有人试图彻底毁掉原始铜铃，她会立刻收回商盟庇护并封锁档案馆地下室。',
          locIds: ['demo_loc_3', 'demo_loc_4'],
          ruleIds: ['demo_rule_1', 'demo_rule_3'],
          desireAndFear: '欲望：维持两界流速平衡直到下一个百年潮汐；恐惧：历史闭环断裂引发现实塌陷。',
          publicIdentity: '耳朵半聋、爱喝凉茶的档案馆管理员，商盟老掌柜的远亲。',
          hiddenTruth: '镜渊斡旋会在灰港的最高联络官，故意把《旧历残页》放到林汐的修表台上。',
          privateScale: '不擅近身搏杀，但能听懂镜渊回声并提前十秒预判雾潮方向；失灵条件：正午烈日无雾时宛如普通老人。',
          maturity: '🟡 暂定草案',
          body: ''
        },
        {
          id: 'demo_char_4',
          code: 'CHAR-4',
          title: '顾寒舟',
          alias: '灯塔司副司长',
          role: '关键对手',
          factionIds: ['demo_fac_1'],
          surfaceCampId: 'demo_camp_1',
          actualCampId: 'demo_camp_1',
          shiftTrigger: '',
          locIds: ['demo_loc_2'],
          ruleIds: ['demo_rule_2'],
          desireAndFear: '欲望：在冷焰彻底熄灭前完成“百人献灯仪式”保住灰港；恐惧：灰港成为第二座沉没空城。',
          publicIdentity: '冷酷理性的守灯高层，市民眼中的铁血守护神。',
          hiddenTruth: '自己也是雾蚀晚期患者，全身包裹特制石棉裹布才勉强压制体温骤降。',
          privateScale: '可单独进入灯塔最顶层禁区并短暂压制暴走冷焰；代价是每动用一次能力寿命折损数月。',
          maturity: '🟢 已锁定定稿',
          body: ''
        },
        {
          id: 'demo_char_5',
          code: 'CHAR-5',
          title: '阿九',
          alias: '潮声社跑腿少年',
          role: '群像配角',
          factionIds: ['demo_fac_2'],
          surfaceCampId: 'demo_camp_2',
          actualCampId: 'demo_camp_2',
          shiftTrigger: '',
          locIds: ['demo_loc_1'],
          ruleIds: [],
          desireAndFear: '欲望：让外堤的渔民不再交不起冷焰税；恐惧：再次被人当作弃子抛在雾里。',
          publicIdentity: '码头送冰水与传单的机灵少年。',
          hiddenTruth: '并不知道潮声社高层打算沉没外堤换取开启镜渊，一直以为只是罢工抗税。',
          privateScale: '纯普通人体魄，胜在熟悉灰港每一条排水暗道。',
          maturity: '💡 灵感孵化',
          body: ''
        }
      ],
      beat: [
        {
          id: 'demo_beat_1',
          code: 'BEAT-1',
          title: '雾夜钟停：铜铃错响',
          order: 10,
          volume: '第一卷·雾钟声',
          worldTrack: '灰港现实线',
          inWorldTime: '新历十年·十月初一子夜',
          granularity: '已落正文',
          draftStatus: '本地已成稿',
          localFileRef: '示例/第01章.txt',
          goalConflictOutcome: '林汐修复顾客送来的生锈铜铃 → 午夜试音时发现全城时钟同时倒走三秒且门外海雾化作实体 → 被灯塔司巡逻队堵在街角。',
          hookAndExpectation: '巡逻队长周沉认出铜铃却故意放行，并低声警告她“千万别让白婆婆看见”。',
          infoGapShift: '【制造信息差】读者与林汐知道周沉放水，却不知周沉是潮声社卧底，也不知道白婆婆才是送铃幕后人。',
          locIds: ['demo_loc_1'],
          charIds: ['demo_char_1', 'demo_char_2'],
          facIds: ['demo_fac_1'],
          ruleIds: ['demo_rule_1', 'demo_rule_2'],
          maturity: '🟢 已锁定定稿',
          body: ''
        },
        {
          id: 'demo_beat_2',
          code: 'BEAT-2',
          title: '档案馆暗门与碳化残页',
          order: 20,
          volume: '第一卷·雾钟声',
          worldTrack: '灰港现实线',
          inWorldTime: '新历十年·十月初三午后',
          granularity: '细纲章节',
          draftStatus: '本地草稿中',
          localFileRef: '示例/第02章.txt',
          goalConflictOutcome: '林汐潜入档案馆核查十年前失踪船员名单 → 白婆婆假装耳聋放她进地下室 → 残页在海风中显影，出现“林汐”本人笔迹。',
          hookAndExpectation: '残页在三十分钟后轰然化灰，唯独留下一行未烧尽的镜渊坐标。',
          infoGapShift: '【深化信息差】林汐以为白婆婆只是好心老太太，实则每一步都落在镜渊斡旋会算计中。',
          locIds: ['demo_loc_3'],
          charIds: ['demo_char_1', 'demo_char_3'],
          facIds: ['demo_fac_3', 'demo_fac_4'],
          ruleIds: ['demo_rule_3'],
          maturity: '🟡 暂定草案',
          body: ''
        },
        {
          id: 'demo_beat_3',
          code: 'BEAT-3',
          title: '百年前的镜像港口（插叙回溯）',
          order: 30,
          volume: '第一卷·雾钟声',
          worldTrack: '镜渊旧历线',
          inWorldTime: '旧历元年·初春（早于主线百年）',
          granularity: '卷纲节拍',
          draftStatus: '细纲就绪',
          localFileRef: '',
          goalConflictOutcome: '未知名的年轻记录者在镜渊岸边铸造第一枚铜铃 → 为救被雾蚀吞没的妹妹强行逆转钟摆 → 造成镜渊时间锚点滞后。',
          hookAndExpectation: '铜铃坠入海中时，水面倒映出的却是百年后林汐的脸。',
          infoGapShift: '【打破读者盲区】读者率先得知镜渊与现实存在时间滞后，先于主角拼出宿命闭环的轮廓。',
          locIds: ['demo_loc_4'],
          charIds: ['demo_char_3'],
          facIds: ['demo_fac_4'],
          ruleIds: ['demo_rule_1', 'demo_rule_2'],
          maturity: '🟠 存在未决依赖',
          body: ''
        },
        {
          id: 'demo_beat_4',
          code: 'BEAT-4',
          title: '外堤封锁与阿九求助',
          order: 40,
          volume: '第一卷·雾钟声',
          worldTrack: '灰港现实线',
          inWorldTime: '新历十年·十月初六黄昏',
          granularity: '卷纲节拍',
          draftStatus: '仅大纲节拍',
          localFileRef: '',
          goalConflictOutcome: '顾寒舟下令调高外堤冷焰税并抓捕“献灯替补” → 阿九带着被重伤的同伴求林汐开暗门避难 → 潮声社与灯塔司当街冲突。',
          hookAndExpectation: '林汐被迫第一次在众人面前摇响铜铃凝雾铺路，暴露铃主身份。',
          infoGapShift: '【打破信息差】顾寒舟与潮声社同时确认“真铃在林汐手中”，两方势力全面围猎开始。',
          locIds: ['demo_loc_1', 'demo_loc_2'],
          charIds: ['demo_char_1', 'demo_char_4', 'demo_char_5'],
          facIds: ['demo_fac_1', 'demo_fac_2'],
          ruleIds: ['demo_rule_1', 'demo_rule_2'],
          maturity: '🟡 暂定草案',
          body: ''
        },
        {
          id: 'demo_beat_5',
          code: 'BEAT-5',
          title: '三号塔对峙：徽章落地',
          order: 50,
          volume: '第二卷·潮底',
          worldTrack: '灰港现实线',
          inWorldTime: '新历十年·十月十五大潮夜',
          granularity: '卷纲节拍',
          draftStatus: '仅大纲节拍',
          localFileRef: '',
          goalConflictOutcome: '顾寒舟强征林汐登塔替换冷焰核心 → 周沉不忍妹妹牺牲且目睹真相，当众扯下灯塔司徽章护住林汐 → 却发现潮声社早已在塔底埋好爆药。',
          hookAndExpectation: '塔底透镜碎裂瞬间，整座灰港外堤被拖入镜渊夹层。',
          infoGapShift: '【全面摊牌】周沉“深水钟”身份彻底暴露，同时阿九也终于发现潮声社高层根本不在乎外堤渔民死活。',
          locIds: ['demo_loc_2', 'demo_loc_4'],
          charIds: ['demo_char_1', 'demo_char_2', 'demo_char_4', 'demo_char_5'],
          facIds: ['demo_fac_1', 'demo_fac_2'],
          ruleIds: ['demo_rule_1'],
          maturity: '💡 灵感孵化',
          body: ''
        }
      ],
      clue: [
        {
          id: 'demo_clue_1',
          code: 'CLUE-1',
          title: '周沉为何深夜放走铃主',
          clueType: '信息差秘密',
          priority: '中观卷级悬念',
          surfaceVsTruth: '表面看似小队长贪懒或同情弱者；实则是潮声社暗桩认出了铜铃频率。',
          charIds: ['demo_char_2', 'demo_char_1'],
          facIds: ['demo_fac_1', 'demo_fac_2'],
          campIds: ['demo_camp_2'],
          ruleIds: ['demo_rule_1'],
          plantedBeatIds: ['demo_beat_1'],
          payoffBeatIds: ['demo_beat_5'],
          status: '已确认闭合',
          body: ''
        },
        {
          id: 'demo_clue_2',
          code: 'CLUE-2',
          title: '档案馆出现林汐本人笔迹之谜',
          clueType: '剧情伏笔',
          priority: '宏观主线期待',
          surfaceVsTruth: '白纸显影出百年前笔迹；需要决定是时间闭环还是同名先祖转世。',
          charIds: ['demo_char_1', 'demo_char_3'],
          facIds: ['demo_fac_4'],
          campIds: ['demo_camp_3'],
          ruleIds: ['demo_rule_3'],
          plantedBeatIds: ['demo_beat_2'],
          payoffBeatIds: [],
          status: '已埋设待回收',
          body: '提示：故意留空回收节拍，用于演示雷达页「未指定回收节点」提醒。'
        },
        {
          id: 'demo_clue_3',
          code: 'CLUE-3',
          title: '镜渊夹层的具体时间滞后倍数与退出代价',
          clueType: '未决依赖',
          priority: 'P0 阻塞核心',
          surfaceVsTruth: '目前只定了夹层流速较慢，尚未拍板进出时记忆损毁与现实时间追平机制。',
          charIds: ['demo_char_3'],
          facIds: ['demo_fac_4'],
          campIds: ['demo_camp_3'],
          ruleIds: ['demo_rule_1'],
          plantedBeatIds: ['demo_beat_3'],
          payoffBeatIds: [],
          status: '待拍板',
          body: ''
        },
        {
          id: 'demo_clue_4',
          code: 'CLUE-4',
          title: '顾寒舟石棉裹布下的真实异化阶段',
          clueType: '剧情伏笔',
          priority: '微观章级伏笔',
          surfaceVsTruth: '前期伪装成严寒旧伤，实际是灯塔司最高机密：守灯人最终都会变成冷焰燃料。',
          charIds: ['demo_char_4'],
          facIds: ['demo_fac_1'],
          campIds: ['demo_camp_1'],
          ruleIds: ['demo_rule_2'],
          plantedBeatIds: ['demo_beat_4'],
          payoffBeatIds: ['demo_beat_5'],
          status: '暂定方向',
          body: ''
        }
      ]
    },
    outline: {
      version: 1,
      parts: [
        {
          id: 'demo_part_1',
          title: '第一部 · 灰港雾钟',
          summary: '围绕初代潮汐铜铃与灯塔司封锁线展开的开篇卷架构。',
          collapsed: false,
          volumes: [
            {
              id: 'demo_vol_1',
              title: '第一卷·雾钟声',
              summary: '建立灰港日常规则，埋设双面暗桩周沉与旧历残页悬念。',
              collapsed: false,
              chapters: [
                {
                  id: 'demo_chap_1',
                  number: 1,
                  title: '子夜旧钟表行与潮湿残页',
                  status: '已落正文',
                  summary: '林汐在维修旧铜铃时无意触动残页显字，结识三号塔巡夜队长周沉。',
                  goalConflictOutcome: '林汐修表糊口却因残留铜锈引来灯塔司巡查 → 周沉表面盘问实则借机掩护 → 两人互留暗语各自带着疑惑收场。',
                  hook: '半小时后白纸彻底碳化前，最后显出一行与兄长笔迹相同的年月日。',
                  infoGapShift: '林汐只知道白婆婆是远亲掌柜，不知她是镜渊斡旋会联络官；周沉认出铜铃来历却按兵不动。',
                  linkedBeatId: 'demo_beat_1',
                  cardSlots: [
                    { id: 'demo_slot_1', typeKey: 'char', cardId: 'demo_char_1', roleNote: '主角开场视角，执铃触发旧历残页', clueAction: '' },
                    { id: 'demo_slot_2', typeKey: 'char', cardId: 'demo_char_2', roleNote: '表面严厉巡夜盘查，暗中放水传递灯塔换防时刻', clueAction: '' },
                    { id: 'demo_slot_3', typeKey: 'loc', cardId: 'demo_loc_1', roleNote: '灰港大雾夜封堤规则压迫氛围', clueAction: '' },
                    { id: 'demo_slot_4', typeKey: 'rule', cardId: 'demo_rule_3', roleNote: '首次展示「海风显字、半小时碳化」代价', clueAction: '' },
                    { id: 'demo_slot_5', typeKey: 'clue', cardId: 'demo_clue_1', roleNote: '铜铃归属疑问在本章首次埋下', clueAction: 'plant' }
                  ],
                  scenes: [
                    {
                      id: 'demo_scn_1',
                      title: '场一 · 钟表柜台前的水痕显影',
                      locationId: 'demo_loc_1',
                      cardRefs: [
                        { typeKey: 'char', cardId: 'demo_char_1' },
                        { typeKey: 'rule', cardId: 'demo_rule_3' },
                        { typeKey: 'clue', cardId: 'demo_clue_1' }
                      ],
                      plot: '窗缝漏进咸湿海风，垫在零件盘下的旧历白纸突然浮出水痕墨迹。林汐正对照兄长旧信核对字迹，巷口响起灯塔司皮靴声。',
                      turn: '距离半小时纸张碳化只剩三分钟，门栓却被周沉敲响。'
                    },
                    {
                      id: 'demo_scn_2',
                      title: '场二 · 假盘查与错位掩护',
                      locationId: 'demo_loc_1',
                      cardRefs: [
                        { typeKey: 'char', cardId: 'demo_char_1' },
                        { typeKey: 'char', cardId: 'demo_char_2' }
                      ],
                      plot: '周沉借口核对铜牌进入铺内，目光扫过柜台铜铃却没有上报，反而把巡夜路线图故意忘在门口伞桶里。',
                      turn: '纸页碳化成灰的瞬间，林汐看清了兄长签名的年份。'
                    }
                  ],
                  updatedAt: '2026-12-03T00:00:00.000Z'
                },
                {
                  id: 'demo_chap_2',
                  number: 2,
                  title: '档案馆暗窗与百年笔迹',
                  status: '细纲就绪',
                  summary: '林汐借还伞赴旧历档案馆核对档案，被白婆婆引向镜渊夹层边缘。',
                  goalConflictOutcome: '欲查百年前航海录 → 档案遭灯塔司提前加密封存 → 白婆婆暗中放开地下室夹门。',
                  hook: '名册页角记录的「无名记录者」生理特征与林汐完全吻合。',
                  infoGapShift: '读者确认白婆婆在暗中引导局势，林汐仍被蒙在鼓里。',
                  linkedBeatId: 'demo_beat_2',
                  cardSlots: [
                    { id: 'demo_slot_6', typeKey: 'char', cardId: 'demo_char_1', roleNote: '主动追查兄长年份', clueAction: '' },
                    { id: 'demo_slot_7', typeKey: 'char', cardId: 'demo_char_3', roleNote: '装聋引路，投喂《旧历残页》真相一角', clueAction: '' },
                    { id: 'demo_slot_8', typeKey: 'loc', cardId: 'demo_loc_3', roleNote: '地下室连通夹层边缘', clueAction: '' },
                    { id: 'demo_slot_9', typeKey: 'clue', cardId: 'demo_clue_2', roleNote: '百年笔迹闭环悬念于此埋设', clueAction: 'plant' }
                  ],
                  scenes: [
                    {
                      id: 'demo_scn_3',
                      title: '场一 · 阁楼茶水间的试探',
                      locationId: 'demo_loc_3',
                      cardRefs: [
                        { typeKey: 'char', cardId: 'demo_char_1' },
                        { typeKey: 'char', cardId: 'demo_char_3' },
                        { typeKey: 'clue', cardId: 'demo_clue_2' }
                      ],
                      plot: '白婆婆佯装耳背把冷茶泼到废籍堆上，恰好激发出那页被封存的百年名册。',
                      turn: '顾寒舟亲信的传令马车突然停在档案馆门外。'
                    }
                  ],
                  updatedAt: '2026-12-03T00:00:00.000Z'
                }
              ]
            },
            {
              id: 'demo_vol_2',
              title: '第二卷·潮底',
              summary: '冷焰灯塔燃料危机爆发，周沉倒戈与灯塔司正面冲突。',
              collapsed: false,
              chapters: [
                {
                  id: 'demo_chap_3',
                  number: 3,
                  title: '三号塔冷焰换芯风波',
                  status: '排卡中',
                  summary: '顾寒舟下令强制征调「冷焰新芯」，周沉面临暴露身份的生死抉择。',
                  goalConflictOutcome: '想拖延征召救出妹妹 → 顾寒舟突袭查验三号塔密室 → 周沉被迫撕下徽章启动备用引信。',
                  hook: '石棉裹布下的暗影已经逼近外堤。',
                  infoGapShift: '顾寒舟发现塔司内部确有暗桩，但误以为是商盟所为。',
                  linkedBeatId: 'demo_beat_4',
                  cardSlots: [
                    { id: 'demo_slot_10', typeKey: 'char', cardId: 'demo_char_2', roleNote: '核心倒戈压力测试场', clueAction: '' },
                    { id: 'demo_slot_11', typeKey: 'char', cardId: 'demo_char_4', roleNote: '副司长高压督战，揭示石棉裹布伏笔', clueAction: '' },
                    { id: 'demo_slot_12', typeKey: 'loc', cardId: 'demo_loc_2', roleNote: '三号塔禁闭室主舞台', clueAction: '' },
                    { id: 'demo_slot_13', typeKey: 'rule', cardId: 'demo_rule_2', roleNote: '冷焰灯塔雾蚀消耗战规则兑现', clueAction: '' },
                    { id: 'demo_slot_14', typeKey: 'clue', cardId: 'demo_clue_4', roleNote: '顾寒舟旧伤真相初露端倪', clueAction: 'hint' }
                  ],
                  scenes: [
                    {
                      id: 'demo_scn_4',
                      title: '场一 · 塔顶灯室对峙',
                      locationId: 'demo_loc_2',
                      cardRefs: [
                        { typeKey: 'char', cardId: 'demo_char_2' },
                        { typeKey: 'char', cardId: 'demo_char_4' },
                        { typeKey: 'rule', cardId: 'demo_rule_2' }
                      ],
                      plot: '灯塔冷焰火舌剧烈摇晃，顾寒舟当众拆开密令封蜡点名林汐，周沉右手按在警报铜阀上进退两难。',
                      turn: '浓雾漫过二层窗台，雾蚀铃声骤然失真。'
                    }
                  ],
                  updatedAt: '2026-12-03T00:00:00.000Z'
                }
              ]
            }
          ]
        }
      ]
    }
  };
}
