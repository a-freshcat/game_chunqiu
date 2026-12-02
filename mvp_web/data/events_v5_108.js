window.EVENTS_V5_108 = {
  "version": "V5_108_Events",
  "total_events": 108,
  "categories": {
    "chronicle": "零、晋国、王畿与河西年代纪（前730—前640）",
    "casus_belli": "一、师出有名与边界争端（宣战借口体系）",
    "agriculture": "二、乡里农桑、水利与民生",
    "kinship": "三、宗族血缘、通婚、授官与隶农改制",
    "tech": "四、科技偷学、游学与工师奇遇",
    "trade": "五、商道互市、行商与盐粮黑市",
    "scout_spy": "六、斥候探雾、暗战奇袭与情报博弈",
    "bandit": "七、占山成王、草莽黑道与洗白转型",
    "dynasty": "八、周礼继承、储君立志与宗亲摄政",
    "crisis": "九、天灾连锁、春秋乱世大危机与筑城终局"
  },
  "events": [
    {
      "id": "EVT_CB_01",
      "category": "casus_belli",
      "era_gen": "all",
      "title": "筑堰断流之争",
      "trigger": {
        "has_neighbor_village": true,
        "season": [
          "spring",
          "summer"
        ]
      },
      "desc": "上游邻村趁春耕擅筑土堰截流，致使我邑数顷新田干涸，乡老群情激愤。",
      "choices": [
        {
          "label": "遣使斥责，立为伐罪之由",
          "desc": "宣告其曲在彼，获得对该村「正当宣战理由」(360日)",
          "effects": {
            "casus_belli_target": 360,
            "prestige": 4,
            "relation_target": -25
          }
        },
        {
          "label": "赠盐十斤，约日轮灌",
          "desc": "花钱买水息事，保全春耕",
          "effects": {
            "salt": -10,
            "grain": 25,
            "relation_target": 10
          }
        },
        {
          "label": "隐忍掘沟引别水",
          "desc": "不启衅端，但族中壮丁颇有怨言",
          "effects": {
            "stability": -4,
            "wood": -12
          },
          "voluntary_cost": {
            "wood": 12
          }
        }
      ]
    },
    {
      "id": "EVT_CB_02",
      "category": "casus_belli",
      "era_gen": "all",
      "title": "越界牧牛踏禾",
      "trigger": {
        "has_neighbor_village": true,
        "season": [
          "summer",
          "autumn"
        ]
      },
      "desc": "邻村牧童驱十余头耕牛闯入我邑青苗地，踏毁十余亩粟禾，对方村正竟庇护不赔。",
      "choices": [
        {
          "label": "扣留耕牛，传檄问罪",
          "desc": "获该村「正当宣战理由」(360日)并夺耕牛补农",
          "effects": {
            "casus_belli_target": 360,
            "grain": 30,
            "relation_target": -30
          }
        },
        {
          "label": "索赔三十财了结",
          "desc": "凭理索偿，不兴刀兵",
          "effects": {
            "wealth": 30,
            "relation_target": -10
          }
        },
        {
          "label": "好言遣返，以示仁厚",
          "desc": "在乡里博得长者之名",
          "effects": {
            "prestige": 6,
            "relation_target": 12,
            "grain": -15
          }
        }
      ]
    },
    {
      "id": "EVT_CB_03",
      "category": "casus_belli",
      "era_gen": "all",
      "title": "盗伐林木越界",
      "trigger": {
        "has_neighbor_village": true
      },
      "desc": "巡山猎户抓获邻村樵夫越界盗伐我邑林木，对方辩称荒山无主。",
      "choices": [
        {
          "label": "断其斧柄，定为侵界之名",
          "desc": "获该村「正当宣战理由」(360日)与没收柴木",
          "effects": {
            "casus_belli_target": 360,
            "wood": 20,
            "relation_target": -25
          }
        },
        {
          "label": "立石为界，收木放人",
          "desc": "明确地界并获小额赔偿",
          "effects": {
            "wood": 15,
            "stability": 2,
            "relation_target": -5
          }
        },
        {
          "label": "许其月纳柴税共伐",
          "desc": "化争端为固定木料进项",
          "effects": {
            "wood": 25,
            "wealth": 10,
            "relation_target": 8
          }
        }
      ]
    },
    {
      "id": "EVT_CB_04",
      "category": "casus_belli",
      "era_gen": "all",
      "title": "逃奴匿藏邻邑",
      "trigger": {
        "has_neighbor_village": true,
        "min_serfs": 2
      },
      "desc": "我邑两名私属隶农趁夜逃入邻村，斥候探明其正藏身对方坞内，邻村矢口否认。",
      "choices": [
        {
          "label": "陈兵索人，宣告讨逋逃",
          "desc": "以春秋「逋逃渊薮」之罪获正当宣战理由",
          "effects": {
            "casus_belli_target": 360,
            "prestige": 3,
            "relation_target": -30
          }
        },
        {
          "label": "出财二十赎回逃奴",
          "desc": "破财保住劳力",
          "effects": {
            "wealth": -20,
            "relation_target": -5
          },
          "voluntary_cost": {
            "wealth": 20
          }
        },
        {
          "label": "借机赦免，免伤邻好",
          "desc": "损失劳力但稳住周边关系",
          "effects": {
            "serfs": -1,
            "stability": 3,
            "relation_target": 10
          }
        }
      ]
    },
    {
      "id": "EVT_CB_05",
      "category": "casus_belli",
      "era_gen": "all",
      "title": "截留过境盐车",
      "trigger": {
        "has_neighbor_village": true
      },
      "desc": "我邑采买归来的盐车路经邻村地界，竟被对方乡勇强收「买路盐」数袋。",
      "choices": [
        {
          "label": "揭其劫道之恶，兴师问罪",
          "desc": "获该村「正当宣战理由」(360日)且得商旅同情",
          "effects": {
            "casus_belli_target": 360,
            "prestige": 5,
            "salt": -5,
            "relation_target": -35
          }
        },
        {
          "label": "忍痛纳财赎回盐车",
          "desc": "保住食盐要紧",
          "effects": {
            "wealth": -25,
            "relation_target": -12
          },
          "voluntary_cost": {
            "wealth": 25
          }
        },
        {
          "label": "暗派猎户夜焚其草垛",
          "desc": "私下报复泄愤，不留明面把柄",
          "effects": {
            "stability": 3,
            "relation_target": -18,
            "prestige": -3
          }
        }
      ]
    },
    {
      "id": "EVT_CB_06",
      "category": "casus_belli",
      "era_gen": "all",
      "title": "祖茔界碑被毁",
      "trigger": {
        "has_neighbor_village": true
      },
      "desc": "邻村垦荒越过山岗，掘毁我宗族立下的石界碑，宗亲长老怒不可遏。",
      "choices": [
        {
          "label": "祭告先祖，立誓讨逆",
          "desc": "宗族战意沸腾，获「正当宣战理由」且征兵稳+5",
          "effects": {
            "casus_belli_target": 360,
            "stability": 5,
            "prestige": 5,
            "relation_target": -35
          }
        },
        {
          "label": "要求对方备牲礼赔罪",
          "desc": "凭宗法大义压迫对方赔财",
          "effects": {
            "wealth": 35,
            "prestige": 4,
            "relation_target": -15
          }
        },
        {
          "label": "重立石碑，暂息兵戈",
          "desc": "避免过早开战，但宗亲不满",
          "effects": {
            "stability": -6,
            "prestige": -5
          }
        }
      ]
    },
    {
      "id": "EVT_CB_07",
      "category": "casus_belli",
      "era_gen": "all",
      "title": "酒宴失礼辱宗",
      "trigger": {
        "has_neighbor_village": true
      },
      "desc": "乡社秋会之上，邻村村正酒后讥笑我主乃「失爵残宗，徒抱破鼎」，满座哗然。",
      "choices": [
        {
          "label": "拔剑断席，宣称雪耻",
          "desc": "周礼重名分，获该村「正当宣战理由」(360日)",
          "effects": {
            "casus_belli_target": 360,
            "prestige": 6,
            "relation_target": -30
          }
        },
        {
          "label": "据礼驳斥，以周室仪度折之",
          "desc": "靠家主纵横/威仪压倒对方",
          "effects": {
            "prestige": 10,
            "stability": 3
          },
          "req": {
            "stat": "dignity",
            "min": 6
          }
        },
        {
          "label": "冷笑拂袖，暗记此仇",
          "desc": "隐忍蓄势",
          "effects": {
            "stability": -2,
            "relation_target": -15
          }
        }
      ]
    },
    {
      "id": "EVT_CB_08",
      "category": "casus_belli",
      "era_gen": "all",
      "title": "驱饥民入我境",
      "trigger": {
        "has_neighbor_village": true,
        "disaster_or_famine": true
      },
      "desc": "灾荒之年，邻村不仅紧闭栅门，还将数十名染病饥民刻意驱赶至我邑地界。",
      "choices": [
        {
          "label": "以「嫁祸邻邦」为名问罪",
          "desc": "获该村「正当宣战理由」(360日)",
          "effects": {
            "casus_belli_target": 360,
            "prestige": 4,
            "relation_target": -25
          }
        },
        {
          "label": "开仓收留饥民，广传仁名",
          "desc": "耗粮救民，增外姓户与高额威望",
          "effects": {
            "grain": -45,
            "ext_households": 2,
            "prestige": 12
          }
        },
        {
          "label": "派乡勇封界拒之门外",
          "desc": "保住口粮，但损威望",
          "effects": {
            "prestige": -6,
            "stability": -2
          }
        }
      ]
    },
    {
      "id": "EVT_CB_09",
      "category": "casus_belli",
      "era_gen": "all",
      "title": "诬告通狄之嫌",
      "trigger": {
        "has_neighbor_village": true,
        "protector_friendly": true
      },
      "desc": "探马回报，邻村派人往解邑进谗，诬称我邑暗中向吕梁狄人私卖铁器。",
      "choices": [
        {
          "label": "向解邑自陈清白，反控邻村构陷",
          "desc": "花财通融并获该村「正当宣战理由」",
          "effects": {
            "wealth": -25,
            "casus_belli_target": 360,
            "jieyi_relation": 6,
            "relation_target": -35
          }
        },
        {
          "label": "直接送重礼稳住解邑官吏",
          "desc": "破财消灾，确保母城不生疑",
          "effects": {
            "wealth": -45,
            "jieyi_relation": 10
          }
        },
        {
          "label": "置之不理，清者自清",
          "desc": "省钱但解邑猜忌上升",
          "effects": {
            "jieyi_relation": -12
          }
        }
      ]
    },
    {
      "id": "EVT_CB_10",
      "category": "casus_belli",
      "era_gen": "all",
      "title": "先礼后兵·借道生衅",
      "trigger": {
        "has_neighbor_village": true,
        "can_fabricate_cb": true
      },
      "desc": "家宰献策：欲图邻村而避「师出无名」之讥，可先遣使假意借道伐狄，料其必拒，即可名正言顺兴兵。",
      "choices": [
        {
          "label": "依计遣使借道，造宣战大义",
          "desc": "耗财25布帛备礼，90日内获该村「正当宣战理由」",
          "effects": {
            "wealth": -25,
            "casus_belli_target": 360,
            "prestige": -2,
            "relation_target": -25
          }
        },
        {
          "label": "改行暗中收买其乡老内应",
          "desc": "多耗财货但攻村时敌守军士气大跌",
          "effects": {
            "wealth": -40,
            "casus_belli_target": 360,
            "target_defense_debuff": 0.25
          }
        },
        {
          "label": "此举失信于乡里，不可行",
          "desc": "坚守周礼信义",
          "effects": {
            "prestige": 5,
            "stability": 2
          }
        }
      ]
    },
    {
      "id": "EVT_CB_11",
      "category": "casus_belli",
      "era_gen": "all",
      "title": "悔婚毁盟之辱",
      "trigger": {
        "has_neighbor_village": true
      },
      "desc": "先前与邻村议定结亲，临期对方见附近豪强势大，竟退回聘礼毁约。",
      "choices": [
        {
          "label": "以「背盟毁礼」宣告讨伐",
          "desc": "获该村「正当宣战理由」(360日)且不损宗法名声",
          "effects": {
            "casus_belli_target": 360,
            "prestige": 5,
            "relation_target": -40
          }
        },
        {
          "label": "索回双倍聘财了断",
          "desc": "收回财货息事",
          "effects": {
            "wealth": 35,
            "prestige": -2,
            "relation_target": -20
          }
        },
        {
          "label": "大度允诺，另择本邑外姓结亲",
          "desc": "趁机拉拢本村外姓大户",
          "effects": {
            "kin_households": 1,
            "ext_households": -1,
            "stability": 5
          }
        }
      ]
    },
    {
      "id": "EVT_CB_12",
      "category": "casus_belli",
      "era_gen": "all",
      "title": "解邑颁令讨逆",
      "trigger": {
        "protector_friendly": true,
        "has_rebel_npc": true
      },
      "desc": "解邑使者驰马而至：东北某大村抗拒上贡，君侯赐我邑「奉辞伐罪」之令，许诺战后赏盐赐田。",
      "choices": [
        {
          "label": "奉命领旨，师出有名",
          "desc": "获得对该拒贡村的合法宣战权，且战后获解邑重赏",
          "effects": {
            "casus_belli_target": 540,
            "salt": 15,
            "jieyi_relation": 15,
            "prestige": 8
          }
        },
        {
          "label": "阳奉阴违，暗通该村换取重利",
          "desc": "收两头好处，但有暴露风险",
          "effects": {
            "wealth": 60,
            "prestige": -6,
            "jieyi_relation": -10
          }
        },
        {
          "label": "称本邑民力凋敝，婉辞推脱",
          "desc": "避免消耗，略损解邑好感",
          "effects": {
            "jieyi_relation": -8
          }
        }
      ]
    },
    {
      "id": "EVT_AGR_01",
      "category": "agriculture",
      "era_gen": "all",
      "title": "白鹿引盐·发现碱滩",
      "trigger": {
        "scout_exploring": true,
        "once": true
      },
      "desc": "村外猎户追逐一头白鹿至干涸河滩，见鹿群舔舐白霜，尝之咸苦——竟是一处天然盐碱滩！",
      "choices": [
        {
          "label": "派民夫刮碱淋卤，立灶煎苦盐（可解锁自煎）",
          "desc": "【可解锁自煎】永久解锁「碱滩煎苦盐」人力槽（耗木产盐），立即得 12 盐（耗 15 木石）",
          "effects": {
            "unlock_bitter_salt": true,
            "salt": 12,
            "wood": -15
          }
        },
        {
          "label": "秘而不宣，先刮取一批私存（可解锁自煎）",
          "desc": "【可解锁自煎】永久解锁「碱滩煎苦盐」人力槽，立即获 8 盐且不惊动外人",
          "effects": {
            "unlock_bitter_salt": true,
            "salt": 8
          }
        },
        {
          "label": "将其献图解邑换取赏赐（放弃自煎）",
          "desc": "【放弃自煎】不解锁煎苦盐槽，仅换取官盐 +25、财货 +40 与解邑好感 +18",
          "effects": {
            "salt": 25,
            "wealth": 40,
            "jieyi_relation": 18
          }
        }
      ]
    },
    {
      "id": "EVT_AGR_02",
      "category": "agriculture",
      "era_gen": "all",
      "title": "黄土深窖防霉奇法",
      "trigger": {
        "season": [
          "autumn",
          "winter"
        ]
      },
      "desc": "老农献策以干草炭灰铺底烘烤深窖，可使地窖存粟三年不霉不生虫。",
      "choices": [
        {
          "label": "拨木炭人力全面推广",
          "desc": "耗木石15，永久降低仓储损耗且本季增粮",
          "effects": {
            "wood": -15,
            "grain": 35,
            "storage_loss_bonus": -0.15
          }
        },
        {
          "label": "仅修公仓深窖",
          "desc": "省料稳妥",
          "effects": {
            "wood": -6,
            "grain": 15
          }
        },
        {
          "label": "农忙无暇顾此",
          "desc": "维持原状",
          "effects": {
            "stability": -1
          }
        }
      ]
    },
    {
      "id": "EVT_AGR_03",
      "category": "agriculture",
      "era_gen": "all",
      "title": "菑田烧荒火势失控",
      "trigger": {
        "season": [
          "spring"
        ]
      },
      "desc": "春耕烧荒开垦菑田时风向骤变，野火蹿入附近灌木林，烟蔽半天。",
      "choices": [
        {
          "label": "亲率青壮掘隔离沟扑救",
          "desc": "保住林木但损耗体力与木料",
          "effects": {
            "wood": -10,
            "stability": 3,
            "prestige": 3
          }
        },
        {
          "label": "任其烧尽，趁灰肥多垦新田",
          "desc": "失林木但秋收增产",
          "effects": {
            "wood": -30,
            "grain": 45,
            "stability": -2
          }
        },
        {
          "label": "令隶农冒火抢救",
          "desc": "保自由户无损但隶农怨恨",
          "effects": {
            "wood": -8,
            "serf_loyalty": -12,
            "stability": -2
          }
        }
      ]
    },
    {
      "id": "EVT_AGR_04",
      "category": "agriculture",
      "era_gen": "all",
      "title": "春旱争井械斗",
      "trigger": {
        "season": [
          "spring",
          "summer"
        ]
      },
      "desc": "连旬无雨，村西古井水位大降，两姓农户争汲浇苗大打出手。",
      "choices": [
        {
          "label": "定刻漏轮汲，宗亲先让一步",
          "desc": "树公允之威，大幅稳住外姓人心",
          "effects": {
            "stability": 6,
            "ext_relation": 8,
            "kin_relation": -4
          }
        },
        {
          "label": "征发人力另掘新井",
          "desc": "耗木石18粮20，彻底解渴",
          "effects": {
            "wood": -18,
            "grain": -20,
            "stability": 5,
            "agri_bonus_season": 0.1
          }
        },
        {
          "label": "严刑杖责带头闹事者",
          "desc": "立威压下骚动，略伤民心",
          "effects": {
            "stability": -3,
            "prestige": 2
          }
        }
      ]
    },
    {
      "id": "EVT_AGR_05",
      "category": "agriculture",
      "era_gen": "all",
      "title": "桑林春蚕丰收",
      "trigger": {
        "season": [
          "summer"
        ]
      },
      "desc": "今岁桑叶肥厚，村中妇孺养蚕缫丝大丰，织出大批素帛麻布。",
      "choices": [
        {
          "label": "公仓按制收布帛充作财货",
          "desc": "直接增加财货储备",
          "effects": {
            "wealth": 45,
            "stability": 2
          }
        },
        {
          "label": "减免布税，赏赐民户",
          "desc": "民心大悦，促进人口繁衍",
          "effects": {
            "stability": 7,
            "prestige": 4
          }
        },
        {
          "label": "精选细帛赠予解邑贵族",
          "desc": "拉近与母城关系",
          "effects": {
            "jieyi_relation": 12,
            "prestige": 3
          }
        }
      ]
    },
    {
      "id": "EVT_AGR_06",
      "category": "agriculture",
      "era_gen": "all",
      "title": "野猪群下山毁粟",
      "trigger": {
        "season": [
          "autumn"
        ]
      },
      "desc": "中条/太行山林中窜出一群硕大野猪，连夜拱毁外围熟粟。",
      "choices": [
        {
          "label": "率猎户与宗亲围猎分肉",
          "desc": "既护庄稼又添肉食振奋民心",
          "effects": {
            "grain": 25,
            "stability": 5,
            "prestige": 3
          }
        },
        {
          "label": "赶入邻村荒野",
          "desc": "祸水东引，损邻村好感",
          "effects": {
            "grain": 10,
            "prestige": -3
          }
        },
        {
          "label": "立木栅驱赶",
          "desc": "耗木料保田",
          "effects": {
            "wood": -12,
            "grain": 15
          }
        }
      ]
    },
    {
      "id": "EVT_AGR_07",
      "category": "agriculture",
      "era_gen": "all",
      "title": "修路掘出先周古窑",
      "trigger": {
        "has_road_project_or_mid": true
      },
      "desc": "民夫平整土坡筑路时，掘出一座保存完好的先周陶窑，尚存大批坚固灰陶瓮与铜范残片。",
      "choices": [
        {
          "label": "陶瓮充作储粮盐器，铜片归工坊",
          "desc": "得实用物资与科技点",
          "effects": {
            "grain": 20,
            "wealth": 20,
            "tech_pts": 35
          }
        },
        {
          "label": "视为周室吉兆，开社祭祖",
          "desc": "大涨威望与稳定度",
          "effects": {
            "prestige": 10,
            "stability": 6,
            "grain": -15
          }
        },
        {
          "label": "尽数卖予过境古物商贾",
          "desc": "换取大笔财货",
          "effects": {
            "wealth": 65
          }
        }
      ]
    },
    {
      "id": "EVT_AGR_08",
      "category": "agriculture",
      "era_gen": "all",
      "title": "河滩退水淤泥肥田",
      "trigger": {
        "season": [
          "autumn",
          "spring"
        ]
      },
      "desc": "汾水退去后在低洼滩涂留下一层厚实肥沃淤泥，试种晚黍长势惊人。",
      "choices": [
        {
          "label": "组织农夫抢种一季",
          "desc": "获丰厚粮食但需担下季河患风险",
          "effects": {
            "grain": 65,
            "stability": 2
          }
        },
        {
          "label": "挖取淤泥运上黄土台地",
          "desc": "耗体力稳增台地肥力",
          "effects": {
            "grain": 35,
            "tech_pts": 20
          }
        },
        {
          "label": "留作牲畜牧场",
          "desc": "稳健省力",
          "effects": {
            "wealth": 20,
            "stability": 2
          }
        }
      ]
    },
    {
      "id": "EVT_AGR_09",
      "category": "agriculture",
      "era_gen": "all",
      "title": "私熬苦盐砍秃林坡",
      "trigger": {
        "using_bitter_salt": true
      },
      "desc": "连月煎熬土盐耗柴极巨，村北半片山坡林木已近砍秃，水土渐松。",
      "choices": [
        {
          "label": "严限伐木区域，改派远山采薪",
          "desc": "降柴薪危机，微降盐产",
          "effects": {
            "wood": -15,
            "stability": 2
          }
        },
        {
          "label": "断盐即死，顾不得许多继续猛砍",
          "desc": "换取急需食盐但永久损林木存量",
          "effects": {
            "salt": 15,
            "wood": -35,
            "stability": -3
          }
        },
        {
          "label": "派商队冒风险外出采买池盐",
          "desc": "花财货换优质池盐",
          "effects": {
            "wealth": -40,
            "salt": 18
          }
        }
      ]
    },
    {
      "id": "EVT_AGR_10",
      "category": "agriculture",
      "era_gen": "all",
      "title": "冬闲编席筑屋",
      "trigger": {
        "season": [
          "winter"
        ]
      },
      "desc": "大雪封山农事歇息，乡老提议趁冬闲统一组织青壮修补屋舍、编织草席换盐。",
      "choices": [
        {
          "label": "官供热粥，统一编织换财",
          "desc": "消耗少量粮食换取财货与木石",
          "effects": {
            "grain": -20,
            "wealth": 40,
            "wood": 15
          }
        },
        {
          "label": "改行冬训乡勇操演战阵",
          "desc": "趁冬闲提升部队士气与军略",
          "effects": {
            "grain": -25,
            "army_morale_bonus": 8,
            "tech_pts": 20
          }
        },
        {
          "label": "放归各户休养生息",
          "desc": "温和回复全村稳定度",
          "effects": {
            "stability": 5
          }
        }
      ]
    },
    {
      "id": "EVT_AGR_11",
      "category": "agriculture",
      "era_gen": "all",
      "title": "古井塌方浑浊",
      "trigger": {
        "season": [
          "summer",
          "autumn"
        ]
      },
      "desc": "连日阴雨冲垮村中一口旧井，井水浑浊发苦，数户小儿腹泻。",
      "choices": [
        {
          "label": "立即封井，拨木石砌砖石新井",
          "desc": "耗料保健康，稳民心",
          "effects": {
            "wood": -16,
            "wealth": -10,
            "stability": 4
          }
        },
        {
          "label": "命人去河边挑水煮沸饮用",
          "desc": "耗柴薪度过难关",
          "effects": {
            "wood": -10,
            "stability": -1
          }
        },
        {
          "label": "请村中巫医作法驱邪",
          "desc": "省料但疫病微耗人口",
          "effects": {
            "wealth": -12,
            "stability": -4
          },
          "voluntary_cost": {
            "wealth": 12
          }
        }
      ]
    },
    {
      "id": "EVT_AGR_12",
      "category": "agriculture",
      "era_gen": "all",
      "title": "秋收社饮庆丰",
      "trigger": {
        "season": [
          "autumn"
        ],
        "min_grain": 250
      },
      "desc": "今年风调雨顺，打谷场上金粟堆山，族人与依附户皆盼设宴同欢。",
      "choices": [
        {
          "label": "大开社宴，不分宗亲外姓同席",
          "desc": "耗粮盐换取大幅稳定度与外姓好感",
          "effects": {
            "grain": -40,
            "salt": -5,
            "stability": 9,
            "ext_relation": 10,
            "prestige": 4
          }
        },
        {
          "label": "依周礼分尊卑设宴",
          "desc": "稳固宗亲核心与威望",
          "effects": {
            "grain": -25,
            "salt": -3,
            "stability": 4,
            "kin_relation": 8,
            "prestige": 6
          }
        },
        {
          "label": "居安思危，赏赐从简入窖备荒",
          "desc": "保住余粮，略失欢心",
          "effects": {
            "grain": 25,
            "stability": -3
          }
        }
      ]
    },
    {
      "id": "EVT_KIN_01",
      "category": "kinship",
      "era_gen": "all",
      "title": "外姓大户求结秦晋",
      "trigger": {
        "min_ext_households": 4
      },
      "desc": "村中外姓归附大户之长携厚礼登门，愿将长女嫁予家主族弟，以求永结姻亲。",
      "choices": [
        {
          "label": "欣然允婚，大办合卺之礼",
          "desc": "将2户外姓永久转化为姻亲户，降征兵掉稳",
          "effects": {
            "wealth": -15,
            "grain": -20,
            "ext_to_kin": 2,
            "stability": 6,
            "prestige": 3
          }
        },
        {
          "label": "收下厚礼，许以旁支联姻",
          "desc": "转化1户姻亲并收聘礼",
          "effects": {
            "wealth": 20,
            "ext_to_kin": 1,
            "stability": 3
          }
        },
        {
          "label": "周室血脉岂容轻混，婉言谢绝",
          "desc": "宗亲长老赞赏，但外姓寒心",
          "effects": {
            "kin_relation": 8,
            "ext_relation": -12,
            "stability": -4
          }
        }
      ]
    },
    {
      "id": "EVT_KIN_02",
      "category": "kinship",
      "era_gen": "all",
      "title": "宗老非议重用外姓",
      "trigger": {
        "has_ext_official": true
      },
      "desc": "数位白发宗亲长老拄杖堵门，责问为何将里正/伍长等要职授予外姓流民，恐大权旁落。",
      "choices": [
        {
          "label": "设宗祠家宴安抚，赠盐布息怒",
          "desc": "耗资端水，保住外姓官职与宗亲忠诚",
          "effects": {
            "wealth": -20,
            "salt": -5,
            "kin_relation": 8,
            "stability": 3
          }
        },
        {
          "label": "明言「大难当前唯才是举」",
          "desc": "硬气力挺外姓，宗老不满但外姓死忠",
          "effects": {
            "ext_relation": 12,
            "kin_relation": -10,
            "prestige": 4
          }
        },
        {
          "label": "顺从宗老，撤换外姓官职",
          "desc": "宗亲大喜，外姓圈层剧烈动荡",
          "effects": {
            "kin_relation": 12,
            "ext_relation": -18,
            "stability": -8
          }
        }
      ]
    },
    {
      "id": "EVT_KIN_03",
      "category": "kinship",
      "era_gen": "all",
      "title": "外姓里正私断田讼",
      "trigger": {
        "min_households": 25
      },
      "desc": "外姓乡老在调解田界纠纷时明显偏袒同乡，宗亲农户告至家主案前。",
      "choices": [
        {
          "label": "秉公重断，罚里正十财以儆效尤",
          "desc": "立严明法度，增威望稳全局",
          "effects": {
            "wealth": 10,
            "prestige": 6,
            "stability": 4,
            "ext_relation": -4
          }
        },
        {
          "label": "各打五十大板，和稀泥了结",
          "desc": "维持表面和气",
          "effects": {
            "stability": -2,
            "prestige": -3
          }
        },
        {
          "label": "睁一只眼闭一只眼，稳住外姓基本盘",
          "desc": "外姓感激但宗亲离心",
          "effects": {
            "ext_relation": 8,
            "kin_relation": -8
          }
        }
      ]
    },
    {
      "id": "EVT_KIN_04",
      "category": "kinship",
      "era_gen": "all",
      "title": "仓正克扣官盐案",
      "trigger": {
        "min_households": 40
      },
      "desc": "核查冬窖账目时发现食盐账实不符，疑似管仓执事暗中克扣倒卖黑市。",
      "choices": [
        {
          "label": "当众革职抄家，追回食盐财货",
          "desc": "铁腕肃贪，大振公仓与民心",
          "effects": {
            "salt": 12,
            "wealth": 35,
            "stability": 6,
            "prestige": 5
          }
        },
        {
          "label": "私下令其双倍补齐，留任观察",
          "desc": "收回损失且不引发人事震荡",
          "effects": {
            "salt": 8,
            "wealth": 20,
            "prestige": -2
          }
        },
        {
          "label": "念其乃宗亲功臣，姑息轻放",
          "desc": "宗亲感念但公仓损耗加剧",
          "effects": {
            "kin_relation": 6,
            "stability": -6,
            "prestige": -6
          }
        }
      ]
    },
    {
      "id": "EVT_KIN_05",
      "category": "kinship",
      "era_gen": "all",
      "title": "隶农趁夜脱逃风波",
      "trigger": {
        "min_serfs": 3
      },
      "desc": "守备松懈之际，三名隶农撬开木栅试图携干粮潜逃，被巡夜猎户撞个正着。",
      "choices": [
        {
          "label": "严刑鞭笞示众，加强看管",
          "desc": "震慑其余隶农，但损稳定与仁名",
          "effects": {
            "stability": -3,
            "prestige": -3,
            "serf_obedience": 15
          }
        },
        {
          "label": "问明苦衷，增配粗盐免其重罚",
          "desc": "耗盐缓和矛盾，防大规模暴动",
          "effects": {
            "salt": -6,
            "grain": -15,
            "serf_obedience": 10,
            "stability": 2
          }
        },
        {
          "label": "借机许诺「耕满五年即可脱籍为民」",
          "desc": "大幅提升隶农产出效率，为改制铺路",
          "effects": {
            "grain": 25,
            "tech_pts": 20,
            "serf_obedience": 12
          }
        }
      ]
    },
    {
      "id": "EVT_KIN_06",
      "category": "kinship",
      "era_gen": "all",
      "title": "老仆泣请放免其子",
      "trigger": {
        "min_serfs": 2
      },
      "desc": "随家族自旧邑逃难而来的老隶农膝行泣请，愿倾尽毕生做苦力，只求放免其独子为自由编户。",
      "choices": [
        {
          "label": "念其忠义，准其子脱籍授田",
          "desc": "1户隶农转外姓编户，全邑赞颂仁厚",
          "effects": {
            "serf_to_ext": 1,
            "stability": 6,
            "prestige": 8
          }
        },
        {
          "label": "令其子立军功方可脱籍",
          "desc": "添一名死战壮丁",
          "effects": {
            "army_morale_bonus": 5,
            "prestige": 2
          }
        },
        {
          "label": "严守主仆旧制，驳回所请",
          "desc": "保住隶农公田红利，微损民心",
          "effects": {
            "stability": -3,
            "prestige": -2
          }
        }
      ]
    },
    {
      "id": "EVT_KIN_07",
      "category": "kinship",
      "era_gen": "all",
      "title": "落魄姬姓远亲寻谱投奔",
      "trigger": {
        "era_gen": [
          1,
          2
        ]
      },
      "desc": "一支衣衫褴褛的远房姬姓支脉捧着残缺宗谱找上门来，共有3户人丁，求家主收留庇护。",
      "choices": [
        {
          "label": "验明宗谱，迎入核心宗亲",
          "desc": "耗粮盐收留，直接壮大珍贵宗亲基本盘！",
          "effects": {
            "grain": -35,
            "salt": -5,
            "kin_households": 3,
            "prestige": 6
          }
        },
        {
          "label": "收留入村，但仅列远亲依附",
          "desc": "耗费略少，增远亲户",
          "effects": {
            "grain": -20,
            "kin_households": 2,
            "stability": 2
          }
        },
        {
          "label": "口粮吃紧，赠十粮打发离去",
          "desc": "保公仓安全，略损宗法威望",
          "effects": {
            "grain": -10,
            "prestige": -5
          },
          "voluntary_cost": {
            "grain": 10
          }
        }
      ]
    },
    {
      "id": "EVT_KIN_08",
      "category": "kinship",
      "era_gen": "all",
      "title": "立功外姓赐姓入谱",
      "trigger": {
        "has_won_battle": true
      },
      "desc": "上次击退外敌时，一名外姓壮士舍身护住旗帜斩敌两人，全军皆言当重赏。",
      "choices": [
        {
          "label": "依古礼赐予宗姓，编入族谱",
          "desc": "大幅收买外姓军心，转化姻亲户",
          "effects": {
            "wealth": -15,
            "ext_to_kin": 2,
            "prestige": 8,
            "stability": 6
          }
        },
        {
          "label": "赏赐三十财与良田十亩",
          "desc": "实打实钱粮嘉奖",
          "effects": {
            "wealth": -30,
            "stability": 5,
            "army_morale_bonus": 6
          }
        },
        {
          "label": "破格提拔为伍长统领乡勇",
          "desc": "强化战力但需留意忠诚",
          "effects": {
            "army_morale_bonus": 10,
            "ext_relation": 10
          }
        }
      ]
    },
    {
      "id": "EVT_KIN_09",
      "category": "kinship",
      "era_gen": "all",
      "title": "伍长擅自私募死士",
      "trigger": {
        "has_ext_official": true,
        "min_households": 45
      },
      "desc": "斥候密报，掌管巡逻的外姓伍长私下用财粮拉拢十余名游侠壮汉，似有拥兵自重之意。",
      "choices": [
        {
          "label": "明升暗降，改授无兵权的田畯",
          "desc": "稳妥收回兵权，耗费些许安抚财货",
          "effects": {
            "wealth": -25,
            "stability": 3,
            "ext_relation": -5
          }
        },
        {
          "label": "招其女为宗室妇，结亲绑牢",
          "desc": "以姻亲彻底化险为夷",
          "effects": {
            "wealth": -20,
            "ext_to_kin": 2,
            "ext_relation": 12
          }
        },
        {
          "label": "连夜派宗亲亲卫解除武装",
          "desc": "彻底绝后患，但外姓震动",
          "effects": {
            "stability": -8,
            "ext_relation": -15,
            "prestige": 4
          }
        }
      ]
    },
    {
      "id": "EVT_KIN_10",
      "category": "kinship",
      "era_gen": "all",
      "title": "族中青壮争分宅地",
      "trigger": {
        "min_households": 30
      },
      "desc": "人口渐稠，几户宗亲与外姓农户为抢占向阳高坡宅地发生激烈争吵。",
      "choices": [
        {
          "label": "家主亲自丈量，按户均分",
          "desc": "耗少许木石立界，稳住两方",
          "effects": {
            "wood": -10,
            "stability": 6,
            "prestige": 3
          }
        },
        {
          "label": "优先照顾宗亲核心",
          "desc": "宗亲满意，外姓微怨",
          "effects": {
            "kin_relation": 8,
            "ext_relation": -6
          }
        },
        {
          "label": "向外圈新开一块宅区并免赋一季",
          "desc": "花成本换取长远人口上限",
          "effects": {
            "grain": -20,
            "stability": 5,
            "households_cap_bonus": 10
          }
        }
      ]
    },
    {
      "id": "EVT_KIN_11",
      "category": "kinship",
      "era_gen": "all",
      "title": "收养战孤为义子",
      "trigger": {
        "has_won_battle": true
      },
      "desc": "清扫战场后发现几名流离失所的健壮孤儿，目光坚毅，族老问如何发落。",
      "choices": [
        {
          "label": "由宗亲抚养，悉心习射御",
          "desc": "耗粮培养未来死忠宗室亲卫",
          "effects": {
            "grain": -25,
            "kin_households": 1,
            "prestige": 5
          }
        },
        {
          "label": "交由外姓工匠学艺",
          "desc": "加速技艺传承",
          "effects": {
            "grain": -15,
            "tech_pts": 35
          }
        },
        {
          "label": "编入隶农干杂役",
          "desc": "零成本补苦力，略损威望",
          "effects": {
            "serfs": 1,
            "prestige": -4
          }
        }
      ]
    },
    {
      "id": "EVT_KIN_12",
      "category": "kinship",
      "era_gen": [
        2,
        3
      ],
      "title": "爰田改制·老宗室反弹",
      "trigger": {
        "has_tech": "tech_pol_3"
      },
      "desc": "我邑推行「爰田释奴、编户齐民」新政后，几位手握大片公田的宗室长老联名抵制，称此举坏了周礼祖制。",
      "choices": [
        {
          "label": "铁腕推行，赐老宗室养老禄粮",
          "desc": "破除阻力，全面释放编户红利",
          "effects": {
            "grain": -50,
            "wealth": -30,
            "stability": 8,
            "tech_pts": 40
          }
        },
        {
          "label": "准宗室保留半数私属隶农",
          "desc": "温和妥协，稳住宗室",
          "effects": {
            "kin_relation": 8,
            "stability": 3
          }
        },
        {
          "label": "暂缓改制以安宗庙",
          "desc": "保宗亲稳定但错失效率红利",
          "effects": {
            "kin_relation": 10,
            "ext_relation": -10,
            "prestige": -5
          }
        }
      ]
    },
    {
      "id": "EVT_TECH_01",
      "category": "tech",
      "era_gen": "all",
      "title": "遣子弟赴解邑游学",
      "trigger": {
        "protector_friendly": true
      },
      "desc": "解邑城中藏有先王水利与冶铸竹简，若备厚礼遣聪慧宗族子弟前往拜师，可大增我邑技艺。",
      "choices": [
        {
          "label": "备财六十、良粟五十遣子弟游学",
          "desc": "光明正大求学，大幅推进当前科技并增解邑好感",
          "effects": {
            "wealth": -60,
            "grain": -50,
            "tech_pts": 130,
            "jieyi_relation": 6
          }
        },
        {
          "label": "仅备薄礼拜访城外乡老",
          "desc": "花小钱学农桑基础",
          "effects": {
            "wealth": -25,
            "tech_pts": 55
          }
        },
        {
          "label": "财用紧张，暂且作罢",
          "desc": "留钱备荒",
          "effects": {}
        }
      ]
    },
    {
      "id": "EVT_TECH_02",
      "category": "tech",
      "era_gen": "all",
      "title": "重金贿赂城中工徒偷师",
      "trigger": {
        "npc_has_higher_tech": true
      },
      "desc": "我邑暗探回报，高等级城邑的铸铜/炼铁作坊有一名好赌工徒，只需塞给他一笔财货，便肯夜绘风箱与范模秘图！",
      "choices": [
        {
          "label": "重金五十财买通，派巧匠夜潜抄图",
          "desc": "高概率窃取对方领先科技大量进度（暴露有掉好感风险）",
          "effects": {
            "wealth": -50,
            "tech_steal_roll": {
              "success_prob": 0.72,
              "tech_pts": 170,
              "fail_rel": -25,
              "fail_prestige": -8
            }
          }
        },
        {
          "label": "加价至八十财，直接买通其举家潜逃来投",
          "desc": "成本高但几乎必成，并获额外工坊助力",
          "effects": {
            "wealth": -80,
            "tech_pts": 200,
            "ext_households": 1,
            "target_relation": -15
          }
        },
        {
          "label": "君子不窃人技，斥退此议",
          "desc": "守周礼得威望",
          "effects": {
            "prestige": 6
          }
        }
      ]
    },
    {
      "id": "EVT_TECH_03",
      "category": "tech",
      "era_gen": "all",
      "title": "偷师败露·城卫扣押我民",
      "trigger": {
        "recent_tech_steal": true
      },
      "desc": "坏消息！我方派去高等级城镇暗中偷学工艺的村民被作坊主当场拿获，城卫扣人并遣使严词质问。",
      "choices": [
        {
          "label": "献财七十赔罪赎人，称其私行",
          "desc": "破财保人保关系",
          "effects": {
            "wealth": -70,
            "target_relation": -10,
            "prestige": -6
          },
          "voluntary_cost": {
            "wealth": 70
          }
        },
        {
          "label": "咬定素不相识，断尾撇清",
          "desc": "不花钱但本村外姓寒心掉稳",
          "effects": {
            "stability": -8,
            "ext_relation": -12,
            "prestige": -8
          }
        },
        {
          "label": "强硬斥责对方无故扣押过境商民",
          "desc": "直接撕破脸，但保住硬汉气势",
          "effects": {
            "target_relation": -35,
            "prestige": 4
          }
        }
      ]
    },
    {
      "id": "EVT_TECH_04",
      "category": "tech",
      "era_gen": [
        1,
        2
      ],
      "title": "流亡周室工师携图叩门",
      "trigger": {
        "min_prestige": 80
      },
      "desc": "一名避祸逃离洛邑的老工师听闻我主乃姬姓远支，抱残缺青铜铸范与木工尺前来求庇。",
      "choices": [
        {
          "label": "执弟子礼迎入，厚供食盐财宅",
          "desc": "招募核心【工师】人才，大幅加速金石营建科技！",
          "effects": {
            "wealth": -45,
            "salt": -10,
            "hire_role": "artisan",
            "tech_pts": 120
          }
        },
        {
          "label": "只出财三十买下其图谱",
          "desc": "得科技点但不养长期工师",
          "effects": {
            "wealth": -30,
            "tech_pts": 90
          }
        },
        {
          "label": "恐招致上级追捕，婉拒门外",
          "desc": "安稳避祸",
          "effects": {
            "prestige": -4
          }
        }
      ]
    },
    {
      "id": "EVT_TECH_05",
      "category": "tech",
      "era_gen": [
        1,
        2
      ],
      "title": "中条山露头铜矿脉",
      "trigger": {
        "scout_exploring": true
      },
      "desc": "斥候在中条山溪谷峭壁下拾得亮绿孔雀石，老矿工验看后大喜：乃上等露天红铜矿苗！",
      "choices": [
        {
          "label": "立即调拨民夫与木炭试采",
          "desc": "直接获铜料并大增金石科技进度",
          "effects": {
            "wood": -25,
            "metal": 18,
            "tech_pts": 80
          }
        },
        {
          "label": "画图密记，留待站稳脚跟再采",
          "desc": "获少量科技点",
          "effects": {
            "tech_pts": 30
          }
        },
        {
          "label": "以矿脉消息向解邑换盐换粮",
          "desc": "快速变现解燃眉之急",
          "effects": {
            "grain": 90,
            "salt": 20,
            "jieyi_relation": 10
          }
        }
      ]
    },
    {
      "id": "EVT_TECH_06",
      "category": "tech",
      "era_gen": [
        2,
        3
      ],
      "title": "太行炭窑鼓风革新",
      "trigger": {
        "has_tech": "tech_build_2"
      },
      "desc": "冶匠发现用牛皮双囊交替鼓风烧硬木炭，炉温猛增，竟将脆硬铁块炼出韧性熟铁！",
      "choices": [
        {
          "label": "重赏工匠，全力投入早期冶铁试验",
          "desc": "耗木料财货，巨幅推进「木炭鼓风炼铁」",
          "effects": {
            "wood": -40,
            "wealth": -35,
            "tech_pts": 160,
            "metal": 12
          }
        },
        {
          "label": "稳步小炉试炼",
          "desc": "低耗稳进",
          "effects": {
            "wood": -15,
            "tech_pts": 70
          }
        },
        {
          "label": "青铜足用，暂不耗费木炭",
          "desc": "省木料",
          "effects": {
            "wood": 15
          }
        }
      ]
    },
    {
      "id": "EVT_TECH_07",
      "category": "tech",
      "era_gen": [
        1,
        2
      ],
      "title": "流亡史官献治水古简",
      "trigger": {
        "min_prestige": 60
      },
      "desc": "一名原属某小邦的落魄读书人流落至河东，携半卷记有沟洫排涝与户籍算术的竹简求见。",
      "choices": [
        {
          "label": "礼聘为「家宰」，赐宅授田",
          "desc": "招募核心【家宰】人才，并获大量农桑与礼法科技点",
          "effects": {
            "wealth": -40,
            "grain": -30,
            "hire_role": "steward",
            "tech_pts": 110
          }
        },
        {
          "label": "留宿抄录竹简后厚赠盘缠",
          "desc": "不增官俸也能拿科技点",
          "effects": {
            "wealth": -20,
            "tech_pts": 75
          }
        },
        {
          "label": "礼送出境",
          "desc": "无损无得",
          "effects": {}
        }
      ]
    },
    {
      "id": "EVT_TECH_08",
      "category": "tech",
      "era_gen": "all",
      "title": "巧匠改良深耕木耜",
      "trigger": {
        "season": [
          "spring"
        ]
      },
      "desc": "村中木匠把青铜/硬木刃口镶嵌于双齿耒耜，试耕黄土台地竟省力三成。",
      "choices": [
        {
          "label": "公仓出料，为全村农户换装",
          "desc": "耗木财，永久微增农产并加科技点",
          "effects": {
            "wood": -20,
            "wealth": -15,
            "tech_pts": 65,
            "grain": 35
          }
        },
        {
          "label": "仅装备公田隶农",
          "desc": "省成本且增公仓粮",
          "effects": {
            "wood": -8,
            "grain": 25
          }
        },
        {
          "label": "嘉奖五财了事",
          "desc": "小奖激励",
          "effects": {
            "wealth": -5,
            "stability": 2,
            "tech_pts": 25
          }
        }
      ]
    },
    {
      "id": "EVT_TECH_09",
      "category": "tech",
      "era_gen": "all",
      "title": "青铜铸范爆裂事故",
      "trigger": {
        "has_tech": "tech_build_2"
      },
      "desc": "作坊浇铸青铜戈时泥范受潮爆裂，烫伤两名学徒，耗损一批珍贵铜料。",
      "choices": [
        {
          "label": "厚恤伤匠，命工师总结烘范规程",
          "desc": "耗财换取宝贵工艺经验与民心",
          "effects": {
            "wealth": -20,
            "stability": 4,
            "tech_pts": 55
          }
        },
        {
          "label": "严责工头赔补铜料",
          "desc": "追回部分损失但挫伤匠心",
          "effects": {
            "wealth": 15,
            "stability": -4
          }
        },
        {
          "label": "重熔废铜改铸农具",
          "desc": "减少损失",
          "effects": {
            "grain": 20
          }
        }
      ]
    },
    {
      "id": "EVT_TECH_10",
      "category": "tech",
      "era_gen": [
        2,
        3
      ],
      "title": "铁犁深耕震动乡里",
      "trigger": {
        "has_tech": "tech_build_3"
      },
      "desc": "我邑首批早期铁口犁投入秋耕，深翻硬土如切腐泥，周边数村乡老纷纷赶来围观惊叹。",
      "choices": [
        {
          "label": "大方示人，广招四方流民与匠人",
          "desc": "大涨威望并吸引外姓来投",
          "effects": {
            "prestige": 14,
            "ext_households": 2,
            "grain": 40
          }
        },
        {
          "label": "严密封锁冶铁工坊防他村偷学",
          "desc": "守住技术代差优势",
          "effects": {
            "tech_pts": 50,
            "prestige": 4
          }
        },
        {
          "label": "向友好邻村高价售卖数具铁农具",
          "desc": "大赚一笔财货与好感",
          "effects": {
            "wealth": 85,
            "prestige": 5
          }
        }
      ]
    },
    {
      "id": "EVT_TECH_11",
      "category": "tech",
      "era_gen": "all",
      "title": "与豪强暗签互换技艺之约",
      "trigger": {
        "has_neutral_or_rival_big": true
      },
      "desc": "邻近一座发育良好的大邑遣密使而来：愿以他们擅长的「山泉引灌/木栅防务」图法，换取我邑余粮与财货。",
      "choices": [
        {
          "label": "爽快成交，以粮财换其秘技",
          "desc": "直接跨界拿高额科技点并拉近关系",
          "effects": {
            "grain": -60,
            "wealth": -35,
            "tech_pts": 135,
            "target_relation": 15
          }
        },
        {
          "label": "改以互派学徒方式交流",
          "desc": "成本减半，各取所需",
          "effects": {
            "wealth": -20,
            "tech_pts": 70,
            "target_relation": 10
          }
        },
        {
          "label": "怀疑有诈，拒之门外",
          "desc": "稳妥不冒险",
          "effects": {}
        }
      ]
    },
    {
      "id": "EVT_TECH_12",
      "category": "tech",
      "era_gen": "all",
      "title": "游猎老匠献复合角弓艺",
      "trigger": {
        "season": [
          "autumn",
          "winter"
        ]
      },
      "desc": "一名被部族驱逐的吕梁老弓匠冻馁倒在村口，怀中紧抱筋角胶漆制弓秘具。",
      "choices": [
        {
          "label": "救活收留，令其传授山地轻步射术",
          "desc": "提升军事科技与斥候/轻步战力",
          "effects": {
            "grain": -20,
            "salt": -4,
            "tech_pts": 85,
            "army_morale_bonus": 6
          }
        },
        {
          "label": "仅买下其随身三张硬弓",
          "desc": "立得军械物资",
          "effects": {
            "wealth": -25,
            "metal": 8
          }
        },
        {
          "label": "狄人不可信，驱离村界",
          "desc": "防细作潜入",
          "effects": {
            "stability": 1
          }
        }
      ]
    },
    {
      "id": "EVT_TRD_01",
      "category": "trade",
      "era_gen": "all",
      "title": "晋地大贾过境求宿",
      "trigger": {
        "season": [
          "spring",
          "summer",
          "autumn"
        ]
      },
      "desc": "一支挂着晋商幡旗的五车大商队暮色中抵近村口，携精盐、青铜器与布帛，愿借宿并顺道互市。",
      "choices": [
        {
          "label": "热情迎入设市，平价购盐购铜",
          "desc": "以优惠汇率补齐急缺食盐与金属",
          "effects": {
            "wealth": -40,
            "salt": 18,
            "metal": 6,
            "prestige": 4
          }
        },
        {
          "label": "仅收十财借宿费，准其与村民自由贸易",
          "desc": "稳赚小钱并让农户增收稳心",
          "effects": {
            "wealth": 20,
            "stability": 4
          }
        },
        {
          "label": "见财起意，夜伏村外劫其货车",
          "desc": "暴富但威望暴跌并惊动解邑官军",
          "effects": {
            "salt": 25,
            "wealth": 80,
            "metal": 10,
            "prestige": -18,
            "jieyi_relation": -20
          }
        }
      ]
    },
    {
      "id": "EVT_TRD_02",
      "category": "trade",
      "era_gen": "all",
      "title": "解池私盐贩夜叩村门",
      "trigger": {
        "season": [
          "autumn",
          "winter"
        ]
      },
      "desc": "几名黑衣私盐贩子趁夜偷越解池巡逻线，扛着二十袋雪白池盐低声叫卖，价钱只有官盐七成。",
      "choices": [
        {
          "label": "压低声音全盘吃下",
          "desc": "极低成本囤盐，若走漏风声损解邑好感",
          "effects": {
            "grain": -42,
            "salt": 20,
            "jieyi_relation": -8
          }
        },
        {
          "label": "扣人缴盐，扭送解邑领赏",
          "desc": "讨好母城换大额好感与财赏",
          "effects": {
            "wealth": 45,
            "jieyi_relation": 18,
            "prestige": 5
          }
        },
        {
          "label": "严词拒买，命其速离",
          "desc": "守法无患",
          "effects": {
            "stability": 1
          }
        }
      ]
    },
    {
      "id": "EVT_TRD_03",
      "category": "trade",
      "era_gen": "all",
      "title": "北岭猎队携毛皮换粟",
      "trigger": {
        "season": [
          "spring",
          "summer"
        ]
      },
      "desc": "北方山岭几名游猎民卸下弓箭，驱赶驮满狐裘羊皮与岩盐的骡马到村外示意互市。",
      "choices": [
        {
          "label": "以粟米六十换取全部毛皮与岩盐",
          "desc": "低价拿盐并得高价毛皮转卖城镇赚差价",
          "effects": {
            "grain": -60,
            "salt": 12,
            "wealth": 55,
            "di_relation": 10
          }
        },
        {
          "label": "再加赠劣质铜刀，顺带打探狄人秋掠动向",
          "desc": "花钱买来西北军情并缓和敌意",
          "effects": {
            "grain": -40,
            "wealth": -15,
            "di_relation": 18,
            "prestige": 3
          }
        },
        {
          "label": "鸣锣戒备，喝令狄人退去",
          "desc": "防其趁机窥探虚实",
          "effects": {
            "stability": 2,
            "di_relation": -8
          }
        }
      ]
    },
    {
      "id": "EVT_TRD_04",
      "category": "trade",
      "era_gen": "all",
      "title": "灾年邻村求赊春种",
      "trigger": {
        "min_grain": 220,
        "has_neighbor_village": true
      },
      "desc": "隔壁一处中立乡聚去岁遭灾，今春连种子都吃光了，村老跪求赊借八十粮，愿以秋收加倍偿还或依附听令。",
      "choices": [
        {
          "label": "慷慨借粮八十，立约结为依附之谊",
          "desc": "耗粮大涨威望与该村好感，铺垫和平招安",
          "effects": {
            "grain": -80,
            "prestige": 12,
            "target_relation": 30,
            "wealth": 30
          }
        },
        {
          "label": "趁危放高利债，秋后须还一百四十粮或抵田",
          "desc": "贪利暴赚但损仁德威望",
          "effects": {
            "grain": -60,
            "wealth": 95,
            "prestige": -6,
            "target_relation": -10
          }
        },
        {
          "label": "自家余粮亦紧，婉言拒绝",
          "desc": "保全公仓",
          "effects": {
            "target_relation": -8
          }
        }
      ]
    },
    {
      "id": "EVT_TRD_05",
      "category": "trade",
      "era_gen": "all",
      "title": "官道新设过路税卡",
      "trigger": {
        "has_road": true
      },
      "desc": "解邑小吏在通往盐池的官道渡口新立木栏，向所有过往商队加收一成过路税。",
      "choices": [
        {
          "label": "照章纳税并塞十财打点税吏",
          "desc": "确保我邑商队畅通无阻",
          "effects": {
            "wealth": -25,
            "jieyi_relation": 6
          }
        },
        {
          "label": "命商队改走山间小径绕行",
          "desc": "免税但路程拉长略耗干粮",
          "effects": {
            "grain": -15,
            "wealth": 10
          }
        },
        {
          "label": "联合周边三村联名向解邑申诉",
          "desc": "靠纵横威望争取减免",
          "effects": {
            "prestige": 6,
            "wealth": 15,
            "jieyi_relation": -4
          }
        }
      ]
    },
    {
      "id": "EVT_TRD_06",
      "category": "trade",
      "era_gen": "all",
      "title": "劣贝薄布混入市集",
      "trigger": {
        "min_households": 30
      },
      "desc": "外地行商拿破损石贝与掺杂短布糊弄我村农户，市集一时大乱。",
      "choices": [
        {
          "label": "立公秤验布官，严惩奸商没收货物",
          "desc": "规范市集秩序，得财且稳民心",
          "effects": {
            "wealth": 30,
            "stability": 5,
            "prestige": 4
          }
        },
        {
          "label": "各退一步调解了事",
          "desc": "平息争端",
          "effects": {
            "stability": 1
          }
        },
        {
          "label": "趁机宣布今后本邑只认实粮与食盐",
          "desc": "回归以物易物，略降商贸活跃",
          "effects": {
            "grain": 20,
            "wealth": -10
          }
        }
      ]
    },
    {
      "id": "EVT_TRD_07",
      "category": "trade",
      "era_gen": "all",
      "title": "商队遭匪求庇护",
      "trigger": {
        "season": [
          "summer",
          "autumn"
        ]
      },
      "desc": "一支满载铜锭与盐包的盐商车队被流寇追赶，仓皇奔至我邑木栅外高呼救命。",
      "choices": [
        {
          "label": "开门迎入并派乡勇驱退追匪",
          "desc": "获商队重谢并大涨威望与解邑好感",
          "effects": {
            "salt": 12,
            "wealth": 45,
            "prestige": 8,
            "jieyi_relation": 10
          }
        },
        {
          "label": "索要三成货物方肯开门庇护",
          "desc": "趁火打劫赚翻，但损商誉",
          "effects": {
            "salt": 18,
            "wealth": 60,
            "prestige": -6
          }
        },
        {
          "label": "紧闭寨门免惹匪祸",
          "desc": "明哲保身",
          "effects": {
            "prestige": -5
          }
        }
      ]
    },
    {
      "id": "EVT_TRD_08",
      "category": "trade",
      "era_gen": "all",
      "title": "修通官道首迎大市",
      "trigger": {
        "has_road_connected": true,
        "once": true
      },
      "desc": "自本邑民夫修通接驳官道的大路后，南来北往的盐车与行商络绎不绝，村口竟自发聚起草市！",
      "choices": [
        {
          "label": "立木棚设定期草市，薄收市租",
          "desc": "长期利好，立获财货与威望",
          "effects": {
            "wealth": 55,
            "salt": 10,
            "prestige": 10,
            "stability": 5
          }
        },
        {
          "label": "免收三月市租广招天下客商",
          "desc": "前期让利，大涨威望与外姓定居",
          "effects": {
            "prestige": 14,
            "ext_households": 1,
            "stability": 6
          }
        },
        {
          "label": "严查入市外人以防细作",
          "desc": "重安全轻财利",
          "effects": {
            "stability": 4,
            "wealth": 15
          }
        }
      ]
    },
    {
      "id": "EVT_TRD_09",
      "category": "trade",
      "era_gen": "all",
      "title": "黑市秘售青铜古戈",
      "trigger": {
        "season": [
          "winter",
          "spring"
        ]
      },
      "desc": "一名神秘行脚商悄悄掀开草席，露出十余柄崭新的周制青铜长戈，开价八十财。",
      "choices": [
        {
          "label": "咬牙买下，迅速武装保卫队",
          "desc": "立刻补充珍贵青铜军备",
          "effects": {
            "wealth": -80,
            "metal": 22,
            "army_morale_bonus": 6
          }
        },
        {
          "label": "以粮食一百二十折价换购",
          "desc": "用余粮换武器",
          "effects": {
            "grain": -120,
            "metal": 22
          }
        },
        {
          "label": "来历不明，恐系官库失窃，拒买",
          "desc": "安全稳妥",
          "effects": {
            "prestige": 2
          }
        }
      ]
    },
    {
      "id": "EVT_TRD_10",
      "category": "trade",
      "era_gen": "all",
      "title": "灾年粮食奇货可居",
      "trigger": {
        "disaster_or_famine": true,
        "min_grain": 300
      },
      "desc": "周边诸村粮价暴涨三倍，多名富户遣仆携重财来我邑高价求购余粮。",
      "choices": [
        {
          "label": "高价售出一百二十粮换取巨额财货与食盐",
          "desc": "趁乱积累筑城第一桶金",
          "effects": {
            "grain": -120,
            "wealth": 140,
            "salt": 15,
            "prestige": -3
          }
        },
        {
          "label": "平价售粮救济周边灾民",
          "desc": "少赚财货，但威望暴涨吸引人口",
          "effects": {
            "grain": -100,
            "wealth": 60,
            "prestige": 15,
            "ext_households": 1
          }
        },
        {
          "label": "紧锁深窖一粒不卖，谨防连年大旱",
          "desc": "绝对稳健防灾",
          "effects": {
            "stability": 3
          }
        }
      ]
    },
    {
      "id": "EVT_TRD_11",
      "category": "trade",
      "era_gen": "all",
      "title": "以铜换盐密约",
      "trigger": {
        "has_copper_or_metal": true
      },
      "desc": "河西渡口来了一名秦地行商，愿用上等白盐高价收购我方手中的铜料/矿石。",
      "choices": [
        {
          "label": "成交！以铜料换回三十袋食盐",
          "desc": "打破解邑食盐垄断的绝佳渠道",
          "effects": {
            "metal": -10,
            "salt": 30,
            "wealth": 20
          }
        },
        {
          "label": "改换青铜礼器与贝币",
          "desc": "扩充财库",
          "effects": {
            "metal": -10,
            "wealth": 75
          }
        },
        {
          "label": "铜料关乎军备，不予外流",
          "desc": "留作自铸兵器",
          "effects": {
            "stability": 2
          }
        }
      ]
    },
    {
      "id": "EVT_TRD_12",
      "category": "trade",
      "era_gen": "all",
      "title": "大盐荒私熬苦盐暴利",
      "trigger": {
        "using_bitter_salt": true,
        "salt_shortage": true
      },
      "desc": "全境盐价飞涨，外围缺盐小村派人求购我邑私熬的土苦盐，愿出天价粮食。",
      "choices": [
        {
          "label": "售出十五苦盐，换回巨额粮食与财货",
          "desc": "大发盐荒横财",
          "effects": {
            "salt": -15,
            "grain": 110,
            "wealth": 50
          }
        },
        {
          "label": "换取对方两户壮丁前来依附",
          "desc": "以盐换人，急速扩充人口",
          "effects": {
            "salt": -15,
            "ext_households": 2,
            "prestige": 4
          }
        },
        {
          "label": "留作本邑自用保命",
          "desc": "稳住本村健康",
          "effects": {
            "stability": 3
          }
        }
      ]
    },
    {
      "id": "EVT_SPY_01",
      "category": "scout_spy",
      "era_gen": "all",
      "title": "斥候误入狄人冬营",
      "trigger": {
        "scout_exploring": true
      },
      "desc": "我方斥候破雾深入西北丘陵山麓，意外撞见一处无人设防的北境游猎冬季储肉营地。",
      "choices": [
        {
          "label": "顺走一批干肉毛皮后迅速撤离",
          "desc": "白捡一批粮财物资",
          "effects": {
            "grain": 45,
            "wealth": 35,
            "di_relation": -10
          }
        },
        {
          "label": "悄然画下地形小径，不惊动敌人",
          "desc": "获山地战法科技点与伏击视野经验",
          "effects": {
            "tech_pts": 45,
            "prestige": 3
          }
        },
        {
          "label": "趁夜放火焚毁其冬粮",
          "desc": "大幅削弱下季狄人南下气势，结下血仇",
          "effects": {
            "prestige": 8,
            "di_relation": -35
          }
        }
      ]
    },
    {
      "id": "EVT_SPY_02",
      "category": "scout_spy",
      "era_gen": "all",
      "title": "截获解邑催粮密简",
      "trigger": {
        "scout_exploring": true
      },
      "desc": "官道斥候在林间拾获一名解邑信使遗落的竹筒，内写解邑今年官仓吃紧，拟向大村加征三成贡赋。",
      "choices": [
        {
          "label": "原封送还解邑以示忠诚",
          "desc": "大涨解邑好感并得赏赐",
          "effects": {
            "jieyi_relation": 16,
            "wealth": 25,
            "prestige": 4
          }
        },
        {
          "label": "暗中抄录传告其他大村，共谋抗税",
          "desc": "拉拢河东豪强，埋下反抗伏笔",
          "effects": {
            "prestige": 6,
            "tech_pts": 25,
            "jieyi_relation": -12
          }
        },
        {
          "label": "提前将公仓余粮转入隐蔽深窖虚报产量",
          "desc": "保住自家粮食免遭加税",
          "effects": {
            "grain": 40,
            "stability": 2
          }
        }
      ]
    },
    {
      "id": "EVT_SPY_03",
      "category": "scout_spy",
      "era_gen": "all",
      "title": "迷雾中的荒村废墟",
      "trigger": {
        "scout_exploring": true
      },
      "desc": "宗社斥候拨开荒野迷雾，发现一座早已荒废的旧邑废墟，残垣下尚埋有未腐的木料与残破石磨。",
      "choices": [
        {
          "label": "派民夫拆运木石铁器回村",
          "desc": "免费获大批营建建材",
          "effects": {
            "wood": 40,
            "metal": 5
          }
        },
        {
          "label": "收殓白骨立冢祭奠",
          "desc": "赢得鬼神敬畏与乡里厚望",
          "effects": {
            "grain": -10,
            "prestige": 10,
            "stability": 4
          }
        },
        {
          "label": "派人仔细搜寻旧窖藏宝",
          "desc": "概率挖出前朝财货与古简",
          "effects": {
            "wealth": 50,
            "tech_pts": 30
          }
        }
      ]
    },
    {
      "id": "EVT_SPY_04",
      "category": "scout_spy",
      "era_gen": "all",
      "title": "擒获邻村窥窖猎户",
      "trigger": {
        "has_neighbor_village": true
      },
      "desc": "巡逻队在村外荒草中抓获一名邻村猎户，正探头点数我邑粮窖与守军人数。",
      "choices": [
        {
          "label": "绑送邻村兴师问罪，立为宣战借口",
          "desc": "获该村「正当宣战理由」(360日)",
          "effects": {
            "casus_belli_target": 360,
            "prestige": 4,
            "relation_target": -25
          }
        },
        {
          "label": "故意引其看虚张声势的假粮堆后放归",
          "desc": "智谋退敌，令邻村不敢轻举妄动",
          "effects": {
            "prestige": 6,
            "relation_target": -5
          }
        },
        {
          "label": "重金二十财策反其作我方内应",
          "desc": "花钱买通情报，得知对方虚实",
          "effects": {
            "wealth": -20,
            "tech_pts": 30
          }
        }
      ]
    },
    {
      "id": "EVT_SPY_05",
      "category": "scout_spy",
      "era_gen": "all",
      "title": "悄无声息吞并后的流言",
      "trigger": {
        "has_silent_annex": true
      },
      "desc": "虽然上次半道截杀了逃信斥候，让解邑蒙在鼓里，但一名过路采药人似乎撞见了战后血迹，在茶摊窃窃私语。",
      "choices": [
        {
          "label": "赠三十财封口，请其离开河东",
          "desc": "花钱彻底摁死风声",
          "effects": {
            "wealth": -30
          },
          "voluntary_cost": {
            "wealth": 30
          }
        },
        {
          "label": "派猎户暗中灭口",
          "desc": "零花销保秘密，但若传开大损威望与稳定",
          "effects": {
            "prestige": -10,
            "stability": -4
          }
        },
        {
          "label": "坦然自若，宣称乃剿灭山贼所留",
          "desc": "拼家主纵横口才蒙混过关",
          "effects": {
            "prestige": 2,
            "jieyi_relation": -5
          }
        }
      ]
    },
    {
      "id": "EVT_SPY_06",
      "category": "scout_spy",
      "era_gen": "all",
      "title": "无故奇袭引发宗老寒心",
      "trigger": {
        "recent_unjustified_war": true
      },
      "desc": "我军未寻正当理由便突袭同乡邻村，虽占得先机，村中多位重礼老者却痛斥「无名兴兵，同于盗跖」，民心浮动。",
      "choices": [
        {
          "label": "速开社祭赏粮，以战利品平息怨言",
          "desc": "破财消灾，拉回稳定度",
          "effects": {
            "grain": -45,
            "wealth": -25,
            "stability": 8
          }
        },
        {
          "label": "宣称「乱世弱肉强食，何拘腐礼」",
          "desc": "稳住军士杀气，但坐实霸道恶名",
          "effects": {
            "prestige": -12,
            "army_morale_bonus": 6
          }
        },
        {
          "label": "厚葬阵亡敌村乡民，礼遇其归降户",
          "desc": "挽回部分威望与同化速度",
          "effects": {
            "grain": -25,
            "prestige": 6,
            "stability": 3
          }
        }
      ]
    },
    {
      "id": "EVT_SPY_07",
      "category": "scout_spy",
      "era_gen": "all",
      "title": "烽火台误报惊邑",
      "trigger": {
        "has_tech": "tech_pol_2"
      },
      "desc": "夜班哨卒误把远山野火当成狄人举火南下，急燃烽燧，全邑老幼连夜惊慌奔入木栅。",
      "choices": [
        {
          "label": "按军法鞭责哨卒，同时嘉奖百姓集结迅速",
          "desc": "整肃军纪兼安民心",
          "effects": {
            "stability": 3,
            "army_morale_bonus": 4
          }
        },
        {
          "label": "顺势搞一次全邑防务演练",
          "desc": "化乌龙为实战练兵",
          "effects": {
            "grain": -15,
            "tech_pts": 25,
            "stability": 2
          }
        },
        {
          "label": "严罚泄愤",
          "desc": "略伤底层士气",
          "effects": {
            "stability": -4
          }
        }
      ]
    },
    {
      "id": "EVT_SPY_08",
      "category": "scout_spy",
      "era_gen": "all",
      "title": "收买敌村怨奴作内应",
      "trigger": {
        "at_war_with_village": true
      },
      "desc": "交战目标村中一名受尽鞭打的隶农趁夜潜至我军营外，愿在攻栅时偷偷拔去门闩。",
      "choices": [
        {
          "label": "许其战后免奴为民并赏十财",
          "desc": "攻城战事倍功半，仁智双收",
          "effects": {
            "wealth": -10,
            "target_defense_debuff": 0.3,
            "prestige": 3
          }
        },
        {
          "label": "仅赏五财用完即弃",
          "desc": "省钱但损信义",
          "effects": {
            "wealth": -5,
            "target_defense_debuff": 0.2,
            "prestige": -4
          }
        },
        {
          "label": "防其诈降设伏，拒而不纳",
          "desc": "稳扎稳打",
          "effects": {
            "stability": 1
          }
        }
      ]
    },
    {
      "id": "EVT_SPY_09",
      "category": "scout_spy",
      "era_gen": "all",
      "title": "山林设伏惊起飞鸟",
      "trigger": {
        "has_ambushing_unit": true
      },
      "desc": "我军轻步潜伏于中条山密林静候敌军，不料几只惊弓山雉扑棱棱飞起，敌军前哨顿时生疑驻足。",
      "choices": [
        {
          "label": "按兵不动，屏息沉住气",
          "desc": "敌军疑心渐消继续踏入伏击圈",
          "effects": {
            "army_morale_bonus": 5,
            "prestige": 3
          }
        },
        {
          "label": "抢先鸣鼓杀出，打其措手不及",
          "desc": "立开接战，拼先手杀伤",
          "effects": {
            "army_morale_bonus": 3
          }
        },
        {
          "label": "悄悄后撤转移至更深险隘",
          "desc": "保住主力不硬拼",
          "effects": {
            "stability": 1
          }
        }
      ]
    },
    {
      "id": "EVT_SPY_10",
      "category": "scout_spy",
      "era_gen": "all",
      "title": "夜袭敌军辎重粮车",
      "trigger": {
        "at_war_major_or_town": true
      },
      "desc": "斥候探明敌军主力后方三格处有一支仅由十余名辅兵看守的运粮牛车队，守备极为松懈。",
      "choices": [
        {
          "label": "派精锐轻步连夜纵火劫粮",
          "desc": "夺获粮盐并令敌主力陷入断粮危机！",
          "effects": {
            "grain": 80,
            "salt": 12,
            "enemy_supply_hit": 1,
            "prestige": 8
          }
        },
        {
          "label": "只烧不抢，速战速撤保零伤亡",
          "desc": "安全重创敌军补给",
          "effects": {
            "enemy_supply_hit": 1,
            "prestige": 5
          }
        },
        {
          "label": "恐防敌军诱饵，按兵观望",
          "desc": "谨防中计",
          "effects": {}
        }
      ]
    },
    {
      "id": "EVT_SPY_11",
      "category": "scout_spy",
      "era_gen": "all",
      "title": "雇佣老猎人探暗道",
      "trigger": {
        "scout_exploring": true
      },
      "desc": "一名熟知中条山与太行山每条兽径的独眼老猎人自荐，愿以二十财带我斥候揭开大片未知迷雾。",
      "choices": [
        {
          "label": "付二十财请其带路",
          "desc": "瞬间点亮大片迷雾并大增斥候移速",
          "effects": {
            "wealth": -20,
            "reveal_fog_radius": 10,
            "tech_pts": 20
          }
        },
        {
          "label": "高薪四十财礼聘其长驻训练斥候",
          "desc": "永久强化斥候侦察能力",
          "effects": {
            "wealth": -40,
            "reveal_fog_radius": 12,
            "scout_vision_bonus": 1
          }
        },
        {
          "label": "省钱自己慢慢摸索",
          "desc": "无消耗",
          "effects": {}
        }
      ]
    },
    {
      "id": "EVT_SPY_12",
      "category": "scout_spy",
      "era_gen": "all",
      "title": "解邑密使暗查失踪邻村",
      "trigger": {
        "has_silent_annex": true,
        "era_gen": [
          2,
          3
        ]
      },
      "desc": "连吞数座外围散村后，解邑终于察觉往年按时交盐换粮的村落杳无音讯，派了两名官道斥候在周边盘桓打听。",
      "choices": [
        {
          "label": "主动备四十财厚礼赴解邑「报称该村遭狄祸自投我庇」",
          "desc": "高明外交话术，彻底洗白吞并事实",
          "effects": {
            "wealth": -40,
            "jieyi_relation": 8,
            "prestige": 3
          }
        },
        {
          "label": "装聋作哑，严令村民闭口不言",
          "desc": "省钱但若再动兵极易触发彻底翻红",
          "effects": {
            "stability": -3,
            "jieyi_relation": -10
          }
        },
        {
          "label": "一不做二不休，连解邑官道斥候一并截杀",
          "desc": "彻底隐藏一时，但一旦事发必迎灭顶讨伐",
          "effects": {
            "prestige": -10,
            "jieyi_suspicion": 25
          }
        }
      ]
    },
    {
      "id": "EVT_BND_01",
      "category": "bandit",
      "era_gen": "all",
      "title": "山下弱村捧粮求安",
      "trigger": {
        "route": "bandit"
      },
      "desc": "山麓一座弱小散村的村老战战兢兢挑着二十粮与两袋粗盐上山，恳求山寨按季定额收租，莫再纵兵抢掠。",
      "choices": [
        {
          "label": "立约「轻收十成之一」，保其不受别匪骚扰",
          "desc": "建立可持续「血包村」，稳收保护费且村落会继续壮大",
          "effects": {
            "grain": 25,
            "salt": 4,
            "add_extort_village": "low",
            "prestige": 3
          }
        },
        {
          "label": "定为常规保护费，另要两车柴木",
          "desc": "均衡收益",
          "effects": {
            "grain": 40,
            "salt": 6,
            "wood": 15,
            "add_extort_village": "mid"
          }
        },
        {
          "label": "嫌太少，顺势下山狠刮一层油水",
          "desc": "短期暴富但该村恐加速逃散",
          "effects": {
            "grain": 75,
            "wealth": 30,
            "prestige": -8,
            "add_extort_village": "high"
          }
        }
      ]
    },
    {
      "id": "EVT_BND_02",
      "category": "bandit",
      "era_gen": "all",
      "title": "狠榨引发「血包村」夜逃",
      "trigger": {
        "route": "bandit",
        "high_extortion": true
      },
      "desc": "因连季保护费索要过重，山下两座依附村竟有半数农户连夜弃屋逃荒，我寨明年粮源眼看缩水！",
      "choices": [
        {
          "label": "立刻减租安民，退还十袋余粮稳住留村人",
          "desc": "及时止损保住长期税基",
          "effects": {
            "grain": -25,
            "stability": 4,
            "extort_relief": true
          }
        },
        {
          "label": "派喽啰追截流民，强掳壮丁上山为隶",
          "desc": "补充山寨苦力，彻底断绝该村生机",
          "effects": {
            "serfs": 2,
            "prestige": -10
          }
        },
        {
          "label": "改换目标，把目光投向更北面的肥村",
          "desc": "流动掠夺",
          "effects": {
            "prestige": -4
          }
        }
      ]
    },
    {
      "id": "EVT_BND_03",
      "category": "bandit",
      "era_gen": [
        2,
        3
      ],
      "title": "解邑密使雇我当「白手套」",
      "trigger": {
        "route": "bandit",
        "controlled_villages_min": 4
      },
      "desc": "我寨控制四五座村落后，解邑官军算过进山剿匪的血本账，竟派密使送来二十袋池盐与青铜戈，雇我下山去砸一座拒不上贡的大开荒村！",
      "choices": [
        {
          "label": "拿盐拿兵，替解邑办了这桩脏活",
          "desc": "白吃官盐军械、与解邑默许共存，还能顺手劫掠目标村",
          "effects": {
            "salt": 20,
            "metal": 12,
            "wealth": 40,
            "jieyi_relation": 15,
            "casus_belli_target": 360
          }
        },
        {
          "label": "收下定金，转身把消息卖给那座大开荒村",
          "desc": "两头通吃赚爆，但激怒解邑",
          "effects": {
            "salt": 10,
            "wealth": 90,
            "jieyi_relation": -35,
            "prestige": -8
          }
        },
        {
          "label": "冷笑拒之：落魄王孙岂作他人鹰犬",
          "desc": "坚守自立气节，威望大涨",
          "effects": {
            "prestige": 12,
            "stability": 4
          }
        }
      ]
    },
    {
      "id": "EVT_BND_04",
      "category": "bandit",
      "era_gen": "all",
      "title": "掳获铸铁匠软禁山洞",
      "trigger": {
        "route": "bandit"
      },
      "desc": "截杀一支过境商队时，喽啰竟活捉了一名精通冶铸的工匠！他神色惊恐，不愿为寇效力。",
      "choices": [
        {
          "label": "软禁山谷作坊，重兵看守逼其铸兵",
          "desc": "立刻大幅加速科技并获兵器，但需占守备人力防逃",
          "effects": {
            "tech_pts": 120,
            "metal": 12,
            "serf_obedience": -8
          }
        },
        {
          "label": "解绑奉酒，自报周室远支家世诚心礼聘",
          "desc": "高威望/重礼可感化为真正【工师】！",
          "effects": {
            "wealth": -40,
            "salt": -8,
            "hire_role": "artisan",
            "tech_pts": 100
          }
        },
        {
          "label": "放归换取百财赎金",
          "desc": "直接变现",
          "effects": {
            "wealth": 90
          }
        }
      ]
    },
    {
      "id": "EVT_BND_05",
      "category": "bandit",
      "era_gen": "all",
      "title": "山寨头目违令屠村",
      "trigger": {
        "route": "bandit"
      },
      "desc": "一名嗜杀小头目收保护费时嫌村民动作慢，竟纵火烧毁数屋并砍杀三名农夫。",
      "choices": [
        {
          "label": "当着山下村民面斩首该头目，赔粮安抚",
          "desc": "立严明匪纪，反赢周边敬畏与威望",
          "effects": {
            "grain": -20,
            "prestige": 10,
            "stability": 4
          }
        },
        {
          "label": "夺其赃物充公，鞭责三十了事",
          "desc": "既得财又留人手",
          "effects": {
            "wealth": 25,
            "prestige": -5
          }
        },
        {
          "label": "纵容不管，草莽本就靠狠辣立威",
          "desc": "威望大跌，周边村落恐慌逃散",
          "effects": {
            "prestige": -14,
            "army_morale_bonus": 5
          }
        }
      ]
    },
    {
      "id": "EVT_BND_06",
      "category": "bandit",
      "era_gen": "all",
      "title": "饥民绝望集体上山投草",
      "trigger": {
        "route": "bandit",
        "disaster_or_famine": true
      },
      "desc": "灾荒肆虐，二十余名饿红眼的青壮农户扛着锄头木棒爬上山隘，大喊宁做山贼不饿死！",
      "choices": [
        {
          "label": "挑精壮收编为山寨轻步，余者垦山谷",
          "desc": "白得兵源与人口，耗粮激增",
          "effects": {
            "grain": -35,
            "ext_households": 3,
            "army_reinforce": 12
          }
        },
        {
          "label": "全部编入山谷挖铜矿苦力",
          "desc": "矿产暴涨但忠诚偏低",
          "effects": {
            "serfs": 3,
            "metal": 10
          }
        },
        {
          "label": "山寨存粮亦紧，只收五名壮汉",
          "desc": "稳妥控制口粮",
          "effects": {
            "grain": -10,
            "army_reinforce": 5
          }
        }
      ]
    },
    {
      "id": "EVT_BND_07",
      "category": "bandit",
      "era_gen": "all",
      "title": "他股野匪抢我「血包村」",
      "trigger": {
        "route": "bandit"
      },
      "desc": "太行山脚窜出一股三十人的外地流寇，竟公然跑到我寨收租的村子门口抢粮夺盐！",
      "choices": [
        {
          "label": "立刻下山痛击流寇，替治下百姓出头",
          "desc": "打赢后护住税基并大涨当地归心与威望",
          "effects": {
            "prestige": 10,
            "grain": 35,
            "stability": 5
          }
        },
        {
          "label": "约对方头领分地盘共喝血酒",
          "desc": "不流血但少了一半地盘收益",
          "effects": {
            "wealth": 20,
            "prestige": -5
          }
        },
        {
          "label": "放任自生自灭",
          "desc": "血包村受损且威信扫地",
          "effects": {
            "prestige": -10,
            "stability": -4
          }
        }
      ]
    },
    {
      "id": "EVT_BND_08",
      "category": "bandit",
      "era_gen": "all",
      "title": "被俘狄人勇士誓死不降",
      "trigger": {
        "has_won_battle": true
      },
      "desc": "击退游猎劫掠队后生擒五名北原游猎精锐，他们怒目圆睁，拒食嗟来之食，绝不肯干农活。",
      "choices": [
        {
          "label": "依军法当众处决，绝后患",
          "desc": "立刻消除治安隐患，但激起狄人血仇",
          "effects": {
            "stability": 4,
            "di_relation": -25,
            "prestige": 2
          }
        },
        {
          "label": "赐烈酒割肉礼遇，许其战时充当斥候先锋",
          "desc": "以豪气收服死士（赌一次忠诚）",
          "effects": {
            "grain": -15,
            "army_reinforce": 5,
            "army_morale_bonus": 6
          }
        },
        {
          "label": "押回向解邑换取赏格食盐",
          "desc": "安全变现",
          "effects": {
            "salt": 15,
            "wealth": 30,
            "jieyi_relation": 8
          }
        }
      ]
    },
    {
      "id": "EVT_BND_09",
      "category": "bandit",
      "era_gen": [
        2,
        3
      ],
      "title": "「安民洗白」·迁民山下誓师",
      "trigger": {
        "route": "bandit",
        "min_households": 60
      },
      "desc": "山寨已攒下雄厚粮财，家宰进言：长居深山终究是草寇，不如停劫安民，拿出周室残鼎祭天，迁民山下开垦设市，迈出立国第一步！",
      "choices": [
        {
          "label": "颁布「止劫安民令」，散财百两洗白转型",
          "desc": "大幅拉升威望、解锁正常招贤与筑城立邑资格！",
          "effects": {
            "wealth": -100,
            "grain": -80,
            "prestige": 65,
            "bandit_washed": true,
            "stability": 10
          }
        },
        {
          "label": "暂且半匪半农，再攒两年资本",
          "desc": "保留劫道收益，延后转型",
          "effects": {
            "wealth": 30
          }
        },
        {
          "label": "老子就爱做逍遥山大王！",
          "desc": "强化山寨战意，但科技与筑城受限",
          "effects": {
            "army_morale_bonus": 10,
            "prestige": -10
          }
        }
      ]
    },
    {
      "id": "EVT_BND_10",
      "category": "bandit",
      "era_gen": "all",
      "title": "官军进山剿匪迷途困谷",
      "trigger": {
        "at_war_with_jieyi": true
      },
      "desc": "一支解邑巡逻队贸然追入中条山浓雾迷谷，战车彻底卡死在碎石隘口动弹不得。",
      "choices": [
        {
          "label": "两翼滚木礌石齐发，趁机全歼缴械",
          "desc": "大获青铜军备与战马，威震河东！",
          "effects": {
            "metal": 20,
            "wealth": 50,
            "prestige": 14,
            "army_morale_bonus": 10
          }
        },
        {
          "label": "围而不杀，放归校尉传话议和",
          "desc": "借胜势逼解邑停战谈和",
          "effects": {
            "jieyi_relation": 25,
            "prestige": 10
          }
        },
        {
          "label": "只劫其随军盐粮后撤",
          "desc": "零伤亡发大财",
          "effects": {
            "grain": 70,
            "salt": 15
          }
        }
      ]
    },
    {
      "id": "EVT_BND_11",
      "category": "bandit",
      "era_gen": "all",
      "title": "山谷深处掘出甘泉",
      "trigger": {
        "route": "bandit"
      },
      "desc": "大旱之年山溪几近断流，寨众在绝壁石缝深掘三丈，竟喷涌出一股清冽山泉！",
      "choices": [
        {
          "label": "垒石护泉，筑蓄水池以备长围",
          "desc": "大幅提升山寨抗旱与久守能力",
          "effects": {
            "wood": -15,
            "stability": 8,
            "prestige": 4
          }
        },
        {
          "label": "就近引泉开辟梯田种粟",
          "desc": "缓解山寨完全无粮产的窘境",
          "effects": {
            "grain": 45,
            "stability": 4
          }
        },
        {
          "label": "立碑称天佑周室远支",
          "desc": "凝聚军心威望",
          "effects": {
            "prestige": 10,
            "stability": 5
          }
        }
      ]
    },
    {
      "id": "EVT_BND_12",
      "category": "bandit",
      "era_gen": "all",
      "title": "过境逃兵携甲投寨",
      "trigger": {
        "era_gen": [
          1,
          2
        ]
      },
      "desc": "晋国内乱溢出十余名身披皮甲的溃兵逃入中条山，愿交出半数兵器换取山寨庇护。",
      "choices": [
        {
          "label": "全盘收编，整训为青铜轻步骨干",
          "desc": "立刻壮大战力，略耗粮盐与稳定",
          "effects": {
            "grain": -30,
            "salt": -6,
            "army_reinforce": 10,
            "metal": 8,
            "stability": -2
          }
        },
        {
          "label": "只收兵器甲胄，给点干粮打发走",
          "desc": "零风险白嫖装备",
          "effects": {
            "grain": -15,
            "metal": 15
          }
        },
        {
          "label": "严防军纪败坏，拒之寨外",
          "desc": "保持山寨纯洁",
          "effects": {
            "stability": 3
          }
        }
      ]
    },
    {
      "id": "EVT_DYN_01",
      "category": "dynasty",
      "era_gen": [
        1,
        2
      ],
      "title": "嫡长子十岁立志",
      "trigger": {
        "heir_age": 10
      },
      "desc": "嫡长子年满十岁，依周礼始就外傅习艺。家主当为其择定主修方向，以定下代治家之风。",
      "choices": [
        {
          "label": "随父巡田理政，习农桑算术",
          "desc": "嫡长子「理政 +3、威仪 +1」",
          "effects": {
            "heir_stat": {
              "admin": 3,
              "dignity": 1
            }
          }
        },
        {
          "label": "从武师习射御兵法与山地战阵",
          "desc": "嫡长子「军略 +3、威仪 +1」",
          "effects": {
            "heir_stat": {
              "military": 3,
              "dignity": 1
            }
          }
        },
        {
          "label": "从流亡士人学周礼辞令与纵横权谋",
          "desc": "嫡长子「纵横 +3、威仪 +2」",
          "effects": {
            "heir_stat": {
              "diplomacy": 3,
              "dignity": 2
            }
          }
        }
      ]
    },
    {
      "id": "EVT_DYN_02",
      "category": "dynasty",
      "era_gen": [
        1,
        2
      ],
      "title": "庶子贤明·废长立幼之惑",
      "trigger": {
        "has_second_son": true
      },
      "desc": "嫡长子性情平庸懦弱，次子却自幼聪慧果敢、深得乡勇爱戴。宗亲中暗生「废长立幼」之议。",
      "choices": [
        {
          "label": "严守周礼宗法，绝不废嫡",
          "desc": "保全威望、宗老忠诚与母族安稳",
          "effects": {
            "prestige": 8,
            "kin_relation": 8,
            "stability": 4
          }
        },
        {
          "label": "破礼废长立幼，改立贤能次子！",
          "desc": "下代家主属性大涨，但扣威望、宗老母族震怒，埋下三代夺权隐患",
          "effects": {
            "depose_heir": true,
            "prestige": -40,
            "kin_relation": -25,
            "ext_relation": -20,
            "stability": -10
          }
        },
        {
          "label": "保留嫡长之位，但命次子辅政掌兵",
          "desc": "折中方案，提升当前军力但增次子野心",
          "effects": {
            "army_morale_bonus": 6,
            "brother_ambition": 25
          }
        }
      ]
    },
    {
      "id": "EVT_DYN_03",
      "category": "dynasty",
      "era_gen": "all",
      "title": "家主亲征负伤卧榻",
      "trigger": {
        "lord_in_combat": true
      },
      "desc": "激战之中流矢擦过家主肩甲，虽击退敌军，创口却红肿发热，需静养一季。",
      "choices": [
        {
          "label": "重金延请良医并暂交宗弟代管庶务",
          "desc": "耗财保命，稳妥度过",
          "effects": {
            "wealth": -35,
            "salt": -5,
            "stability": 2
          }
        },
        {
          "label": "带伤强撑巡视木栅以安军心",
          "desc": "大振全军士气与威望，但增伤重早逝风险",
          "effects": {
            "prestige": 12,
            "army_morale_bonus": 10,
            "lord_health": -20
          }
        },
        {
          "label": "命嫡子趁机监理公仓历练",
          "desc": "提前历练储君",
          "effects": {
            "heir_stat": {
              "admin": 1,
              "dignity": 1
            }
          }
        }
      ]
    },
    {
      "id": "EVT_DYN_04",
      "category": "dynasty",
      "era_gen": [
        1,
        2
      ],
      "title": "弥留托孤·择定摄政叔父",
      "trigger": {
        "lord_dying_young_heir": true
      },
      "desc": "家主病重弥留，嫡长子尚幼未满十六岁冠礼。榻前立着忠厚但平庸的亲弟与手握重村、才干卓绝的堂叔，须择一人摄政。",
      "choices": [
        {
          "label": "托孤亲弟（守礼忠义高，属性平平）",
          "desc": "幼主极安全，16岁几乎稳迎「周公归政」",
          "effects": {
            "set_regent": "loyal_brother",
            "stability": 4
          }
        },
        {
          "label": "托孤能干堂叔（理政军略高，野心暗藏）",
          "desc": "能扛过乱世危局，但冠礼时恐遭索邑或擅权！",
          "effects": {
            "set_regent": "capable_uncle",
            "grain": 30
          }
        },
        {
          "label": "命亲弟与外姓里正共同辅政制衡",
          "desc": "互相牵制降野心，但内耗微降产出",
          "effects": {
            "set_regent": "balanced_council",
            "stability": -2
          }
        }
      ]
    },
    {
      "id": "EVT_DYN_05",
      "category": "dynasty",
      "era_gen": [
        2,
        3
      ],
      "title": "摄政叔父私扩旁支采邑",
      "trigger": {
        "is_regency": true
      },
      "desc": "摄政叔父执政数载，趁新附庸村归降之际，未报宗庙便将其划归自己支系名下管辖。",
      "choices": [
        {
          "label": "幼主年少隐忍，暂且默许",
          "desc": "维持表面和睦，但叔父野心大涨",
          "effects": {
            "regent_ambition": 18,
            "stability": 2
          }
        },
        {
          "label": "暗联络老家宰与外姓乡老上书谏止",
          "desc": "压制叔父野心，微损宗室和气",
          "effects": {
            "regent_ambition": -12,
            "regent_loyalty": -8,
            "prestige": 4
          }
        },
        {
          "label": "趁机要求叔父出钱粮修主邑城防作为交换",
          "desc": "以退为进充实主邑",
          "effects": {
            "wood": 30,
            "wealth": 35,
            "regent_ambition": 10
          }
        }
      ]
    },
    {
      "id": "EVT_DYN_06",
      "category": "dynasty",
      "era_gen": [
        2,
        3
      ],
      "title": "十六冠礼·周公归政",
      "trigger": {
        "regency_end": "loyal"
      },
      "desc": "新君年满十六，宗庙行加冠大礼！摄政叔父双手捧上祖传青铜残鼎与公仓印信，涕泣稽首归政，退居宗老辅佐。",
      "choices": [
        {
          "label": "厚赐良田布帛，尊为「仲父」",
          "desc": "最美满和平过渡，威望大涨、全邑同心！",
          "effects": {
            "end_regency": true,
            "prestige": 20,
            "stability": 12,
            "kin_relation": 15
          }
        },
        {
          "label": "乘宗室和睦大赦隶农与轻赋一季",
          "desc": "顺势拉满民心开启盛世",
          "effects": {
            "end_regency": true,
            "prestige": 15,
            "stability": 15,
            "grain": -30
          }
        }
      ]
    },
    {
      "id": "EVT_DYN_07",
      "category": "dynasty",
      "era_gen": [
        2,
        3
      ],
      "title": "十六冠礼·割邑安抚",
      "trigger": {
        "regency_end": "compromise"
      },
      "desc": "新君加冠亲政之日，执政多年的叔父虽交出主邑大权，却当庭要求世袭领有最富庶的一座附庸乡聚作为养老采邑。",
      "choices": [
        {
          "label": "忍痛割邑安抚，和平收回主邑大权",
          "desc": "免起内战，但旁支坐大埋下三代隐患",
          "effects": {
            "end_regency": true,
            "vassal_tribute_debuff": 0.25,
            "stability": 4,
            "prestige": -5
          }
        },
        {
          "label": "严词拒绝，只给百财养老金",
          "desc": "守住领地完整，但叔父怒带几户亲信出走",
          "effects": {
            "end_regency": true,
            "wealth": -60,
            "kin_households": -2,
            "stability": -6,
            "prestige": 8
          }
        }
      ]
    },
    {
      "id": "EVT_DYN_08",
      "category": "dynasty",
      "era_gen": [
        2,
        3
      ],
      "title": "十六冠礼·强宗擅权清君侧",
      "trigger": {
        "regency_end": "usurp"
      },
      "desc": "大祸临头！野心爆棚的摄政叔父竟效仿「曲沃代翼」，扣押宗谱拒不还政，欲废黜新君自立！",
      "choices": [
        {
          "label": "暗结外姓伍长与忠诚亲卫，连夜清君侧！",
          "desc": "验收初代外姓亲缘化成果：外姓关系高则一举平叛立威！",
          "effects": {
            "end_regency": true,
            "coup_check": "ext_allies",
            "prestige": 25,
            "stability": -8
          }
        },
        {
          "label": "忍辱负重，许以半壁附庸与家宰高位妥协",
          "desc": "保住性命与主邑名号，但威望重创",
          "effects": {
            "end_regency": true,
            "prestige": -30,
            "wealth": -80,
            "stability": -6
          }
        }
      ]
    },
    {
      "id": "EVT_DYN_09",
      "category": "dynasty",
      "era_gen": [
        2,
        3
      ],
      "title": "外戚母族干政索官",
      "trigger": {
        "min_kin_ext_marriages": 2
      },
      "desc": "家主夫人出身本邑显赫外姓大户，其兄长恃功登门，直索仓正/盐执事肥缺。",
      "choices": [
        {
          "label": "勉为其难授职，严约不得贪墨",
          "desc": "外戚大喜，微降公仓效率",
          "effects": {
            "ext_relation": 12,
            "wealth": -15,
            "stability": 2
          }
        },
        {
          "label": "赐财三十安抚，坚称官位须凭实绩",
          "desc": "守住官制清廉",
          "effects": {
            "wealth": -30,
            "prestige": 6
          }
        },
        {
          "label": "厉声斥退，严禁后宅干政",
          "desc": "树家主威严，外戚寒心",
          "effects": {
            "prestige": 8,
            "ext_relation": -12,
            "stability": -3
          }
        }
      ]
    },
    {
      "id": "EVT_DYN_10",
      "category": "dynasty",
      "era_gen": [
        2,
        3
      ],
      "title": "绝嗣危局·过继旁支宗子",
      "trigger": {
        "no_direct_heir": true
      },
      "desc": "天不假年，本支竟无直系男丁可承大宗香火，族老齐聚宗庙商议依周礼过继续嗣。",
      "choices": [
        {
          "label": "从亲近旁支中过继贤明宗子承大宗",
          "desc": "合法续承香火，绝不 Game Over",
          "effects": {
            "adopt_heir": "branch_capable",
            "prestige": -5,
            "stability": 4
          }
        },
        {
          "label": "行「兄终弟及」旧礼立亲弟为嗣",
          "desc": "权力交接最稳固",
          "effects": {
            "adopt_heir": "brother",
            "stability": 6
          }
        }
      ]
    },
    {
      "id": "EVT_DYN_11",
      "category": "dynasty",
      "era_gen": [
        2,
        3
      ],
      "title": "残鼎重铸铭文祭祖",
      "trigger": {
        "min_prestige": 200,
        "has_tech": "tech_build_2"
      },
      "desc": "我族立业渐成，工师请示：可将祖传裂纹青铜残鼎妥善修补，另铸一尊新鼎刻录三代拓荒功业，陈于宗庙。",
      "choices": [
        {
          "label": "耗铜材财货铸新铭鼎，告祭河东百村",
          "desc": "大涨宗法威望与全邑凝聚力",
          "effects": {
            "metal": -12,
            "wealth": -50,
            "prestige": 35,
            "stability": 10
          }
        },
        {
          "label": "只修残鼎不铸新器，以铭先祖流离之苦",
          "desc": "俭朴自励，省料仍得清望",
          "effects": {
            "wealth": -15,
            "prestige": 18,
            "stability": 6
          }
        }
      ]
    },
    {
      "id": "EVT_DYN_12",
      "category": "dynasty",
      "era_gen": [
        3
      ],
      "title": "三代宗室分房析产",
      "trigger": {
        "era_gen": 3,
        "min_vassals": 3
      },
      "desc": "传至第三代，宗亲枝繁叶茂已衍出数个房头，各房叔伯纷纷请求分封附庸乡聚世袭管领。",
      "choices": [
        {
          "label": "依周礼分封二房管领边缘附庸，主邑直辖核心",
          "desc": "平衡宗室、激发拓荒动力，须防后期尾大不掉",
          "effects": {
            "kin_relation": 15,
            "stability": 8,
            "prestige": 10
          }
        },
        {
          "label": "推行集权「邑宰任免制」，只给禄粮不分世袭地",
          "desc": "迈向战国郡县雏形！宗室微怨但主邑统治力暴涨",
          "effects": {
            "kin_relation": -10,
            "tech_pts": 60,
            "prestige": 12,
            "vassal_loyalty_bonus": 10
          }
        }
      ]
    },
    {
      "id": "EVT_CRI_01",
      "category": "crisis",
      "era_gen": "all",
      "title": "汾河夏汛·浊浪漫堤",
      "trigger": {
        "season": [
          "summer"
        ],
        "disaster": "flood"
      },
      "desc": "连月暴雨致使汾水暴涨三丈，浑黄浊浪漫过河滩，两岸河谷低地一片泽国，唯有高阶黄土台地安然无恙！",
      "choices": [
        {
          "label": "抽调全部水利民夫抢堵堤口，开窖救低地灾民",
          "desc": "减轻减产、护住木栅并收拢人心",
          "effects": {
            "wood": -25,
            "grain": -35,
            "flood_mitigation": 0.4,
            "stability": 6,
            "prestige": 8
          }
        },
        {
          "label": "弃守低洼滩田，急迁百姓牲畜上高台避险",
          "desc": "保住人丁零伤亡，放弃部分夏收",
          "effects": {
            "grain": -55,
            "stability": 3
          }
        },
        {
          "label": "趁邻近低地村落受淹崩溃，派斥候去迎流民",
          "desc": "借灾抄底抢人！",
          "effects": {
            "grain": -30,
            "ext_households": 3,
            "prestige": 4
          }
        }
      ]
    },
    {
      "id": "EVT_CRI_02",
      "category": "crisis",
      "era_gen": "all",
      "title": "大旱焦土·巫祝祈雨",
      "trigger": {
        "season": [
          "summer"
        ],
        "disaster": "drought"
      },
      "desc": "赤日炎炎两月滴雨未降，黄土龟裂，村中巫祝称天降旱魃，请杀十牛厚祭山川。",
      "choices": [
        {
          "label": "不信鬼神，把祭资尽数投入引泉挖渠",
          "desc": "务实抗旱，大幅抵消旱灾减产",
          "effects": {
            "wealth": -25,
            "wood": -15,
            "drought_mitigation": 0.35,
            "tech_pts": 20
          }
        },
        {
          "label": "简仪祈雨安抚人心，同时限水轮灌",
          "desc": "兼顾稳定与防灾",
          "effects": {
            "grain": -20,
            "stability": 6,
            "drought_mitigation": 0.15
          }
        },
        {
          "label": "依巫祝大祭祈雨",
          "desc": "安抚愚民极稳民心，但耗费粮食财货",
          "effects": {
            "grain": -45,
            "wealth": -30,
            "stability": 10
          }
        }
      ]
    },
    {
      "id": "EVT_CRI_03",
      "category": "crisis",
      "era_gen": "all",
      "title": "旱后飞蝗蔽日",
      "trigger": {
        "season": [
          "autumn"
        ],
        "disaster": "locust"
      },
      "desc": "大旱之后河床干涸，亿万飞蝗自西南腾空而起，蔽日遮天扑向成熟粟田！",
      "choices": [
        {
          "label": "全村老幼齐出，举火把挖沟扑杀炒蝗充饥",
          "desc": "倾尽全力保住大半秋收，顺带补充口粮",
          "effects": {
            "stability": -2,
            "locust_mitigation": 0.45,
            "grain": 20
          }
        },
        {
          "label": "优先死保公仓核心良田",
          "desc": "保公仓安全，自由户受损掉稳",
          "effects": {
            "stability": -7,
            "locust_mitigation": 0.25
          }
        },
        {
          "label": "提前抢收半熟青粟入窖",
          "desc": "止损保底",
          "effects": {
            "grain": -30,
            "stability": -1
          }
        }
      ]
    },
    {
      "id": "EVT_CRI_04",
      "category": "crisis",
      "era_gen": "all",
      "title": "早霜突降·秋收腰斩",
      "trigger": {
        "season": [
          "autumn"
        ],
        "disaster": "early_frost"
      },
      "desc": "重阳未至北风骤起，一夜严霜打蔫大片未熟晚禾，西北吕梁狄人亦因草枯南下蠢蠢欲动。",
      "choices": [
        {
          "label": "紧急焚草熏烟护苗，同时增派北境斥候",
          "desc": "耗柴护田兼防狄人秋掠",
          "effects": {
            "wood": -20,
            "grain": 25,
            "stability": 3
          }
        },
        {
          "label": "立刻减免今秋一半田租安民过冬",
          "desc": "公仓让利，稳住全村不逃荒",
          "effects": {
            "grain": -45,
            "stability": 10,
            "prestige": 6
          }
        },
        {
          "label": "加紧收税囤入公仓备战冬掠",
          "desc": "公仓充实但农户吃紧掉稳",
          "effects": {
            "grain": 35,
            "stability": -8
          }
        }
      ]
    },
    {
      "id": "EVT_CRI_05",
      "category": "crisis",
      "era_gen": "all",
      "title": "流民潮带来疫疠",
      "trigger": {
        "has_refugees": true
      },
      "desc": "灾年大批流民涌入后，村东草棚突发高热咳血疫病，人心惶惶。",
      "choices": [
        {
          "label": "速建村外隔离草舍，拨草药盐水救治",
          "desc": "耗盐财控住疫情，保住人口与威望",
          "effects": {
            "salt": -12,
            "wealth": -30,
            "stability": 5,
            "prestige": 8
          }
        },
        {
          "label": "严封村东栅门，断绝往来任其自生自灭",
          "desc": "保核心宗亲零感染，但外姓伤亡惨重",
          "effects": {
            "ext_households": -2,
            "stability": -8,
            "prestige": -10
          }
        },
        {
          "label": "将染病流民尽数驱离出境",
          "desc": "冷酷止损，恶名远扬",
          "effects": {
            "ext_households": -1,
            "prestige": -14
          }
        }
      ]
    },
    {
      "id": "EVT_CRI_06",
      "category": "crisis",
      "era_gen": "all",
      "title": "大股流民叩门求收留",
      "trigger": {
        "season": [
          "autumn",
          "winter"
        ]
      },
      "desc": "一支由十二户逃难农户组成的流民队伍跋涉至村口，带头老者称愿献出身家换取入籍庇护。",
      "choices": [
        {
          "label": "开仓煮粥，全数接纳编入外姓户",
          "desc": "耗粮盐一口气暴涨4户外姓劳动力与威望！",
          "effects": {
            "grain": -55,
            "salt": -8,
            "ext_households": 4,
            "prestige": 8
          }
        },
        {
          "label": "只收青壮五户，余者赠粮劝往他处",
          "desc": "精准吸纳优质劳动力",
          "effects": {
            "grain": -25,
            "ext_households": 2,
            "prestige": 2
          }
        },
        {
          "label": "强迫其签身契编为隶农方准入村",
          "desc": "免费获大批隶农，但损威望且增看管压力",
          "effects": {
            "grain": -20,
            "serfs": 3,
            "prestige": -10
          }
        }
      ]
    },
    {
      "id": "EVT_CRI_07",
      "chronicleDeprecated": true,
      "category": "crisis",
      "era_gen": [
        1,
        2
      ],
      "title": "【旧档兼容危机】宗室内战溃兵潮",
      "trigger": {
        "year_min": 14,
        "once": true
      },
      "desc": "晋国大宗与曲沃小宗爆发惨烈内战！上级诸侯疯狂向解邑抽调战车军粮，多股溃兵逃卒沿官道四散劫掠，大批落魄士人与工匠逃入河东荒野！",
      "choices": [
        {
          "label": "高悬周室远支旗帜，趁乱广招流亡士人与工师",
          "desc": "千载难逢的人才抄底窗口！",
          "effects": {
            "wealth": -50,
            "grain": -40,
            "tech_pts": 150,
            "spawn_crisis": "quwo_deserters",
            "prestige": 12
          }
        },
        {
          "label": "收紧防务，专伺山地伏击孤立溃兵缴获青铜甲械",
          "desc": "发一笔战争财",
          "effects": {
            "metal": 18,
            "spawn_crisis": "quwo_deserters",
            "army_morale_bonus": 8
          }
        },
        {
          "label": "乘解邑抽兵空虚，拒交今岁贡赋",
          "desc": "省下重税但与解邑结怨",
          "effects": {
            "grain": 80,
            "wealth": 50,
            "jieyi_relation": -25,
            "spawn_crisis": "quwo_deserters"
          }
        }
      ]
    },
    {
      "id": "EVT_CRI_08",
      "category": "crisis",
      "era_gen": [
        1,
        2
      ],
      "title": "【地方灾荒】河东大旱与解邑「闭籴」",
      "trigger": {
        "year_min": 16,
        "once": true
      },
      "desc": "河东连季旱蝗击穿解邑官仓！城内粮价飞涨，解邑宣布「闭籴（严禁粮食出城）」，并将池盐暴涨三倍且只收粮食！饥荒弱村正成片化作流寇！",
      "choices": [
        {
          "label": "启动碱滩苦盐自救，凭深窖余粮抄底吸纳半河谷流民",
          "desc": "乱世活菩萨，逆势暴涨人口！",
          "effects": {
            "grain": -80,
            "ext_households": 5,
            "prestige": 20,
            "spawn_crisis": "great_famine"
          }
        },
        {
          "label": "紧闭木栅死守深窖，高价售粮换取三倍盐财",
          "desc": "暴赚筑城资本",
          "effects": {
            "grain": -90,
            "salt": 35,
            "wealth": 120,
            "spawn_crisis": "great_famine"
          }
        },
        {
          "label": "备粮救济解邑官仓，换取永久减免贡赋特权",
          "desc": "雪中送炭绑牢母城",
          "effects": {
            "grain": -120,
            "jieyi_relation": 35,
            "prestige": 18,
            "spawn_crisis": "great_famine"
          }
        }
      ]
    },
    {
      "id": "EVT_CRI_09",
      "category": "crisis",
      "era_gen": [
        2
      ],
      "title": "【北原风雪】北境诸部合兵南牧",
      "trigger": {
        "year_min": 28,
        "once": true
      },
      "desc": "极寒灾年，北岭、北原诸游猎部竟在强力酋帅统合下合兵南牧！外圈散村风声鹤唳，解邑紧闭城门发布悬赏求援！",
      "choices": [
        {
          "label": "揭榜接悬赏：不硬碰主力，专打其偏师与牛羊辎重营！",
          "desc": "高回报游击战，获海量池盐、兵器与威望",
          "effects": {
            "salt": 30,
            "metal": 15,
            "prestige": 25,
            "jieyi_relation": 25,
            "spawn_crisis": "di_invasion"
          }
        },
        {
          "label": "坚壁清野携民固守险隘，坐视解邑与狄人两败俱伤",
          "desc": "保全实力渔翁得利",
          "effects": {
            "stability": 5,
            "spawn_crisis": "di_invasion"
          }
        },
        {
          "label": "暗向狄帅纳粮买平安，借狄人之手削弱周边竞争大村",
          "desc": "险中求利，但恶名昭彰",
          "effects": {
            "grain": -70,
            "di_relation": 20,
            "prestige": -18,
            "spawn_crisis": "di_invasion"
          }
        }
      ]
    },
    {
      "id": "EVT_CRI_10",
      "chronicleDeprecated": true,
      "category": "crisis",
      "era_gen": [
        3
      ],
      "title": "【旧档兼容危机】大国过境（旧版随机条）",
      "trigger": {
        "year_min": 42,
        "once": true
      },
      "desc": "西侧黄河古渡与南侧虞坂古道尘烟蔽天！外部超级大国先锋主力（含十余乘战车方阵）兵临河东，解邑遭围、解池停产爆发大盐荒，河东秩序瞬间倾覆！",
      "choices": [
        {
          "label": "藏粮入窖、携民退入险地，派轻步专吃其外派征粮队！",
          "desc": "以游击拖垮大国后勤，静待权力真空取河东而代之！",
          "effects": {
            "prestige": 30,
            "army_morale_bonus": 12,
            "spawn_crisis": "superpower_transit"
          }
        },
        {
          "label": "派纵横使者持周室宗谱献粮劳军，换取大国敕免我邑",
          "desc": "破财免战火，保住全邑完好",
          "effects": {
            "grain": -150,
            "wealth": -120,
            "prestige": 10,
            "spawn_crisis": "superpower_transit"
          }
        },
        {
          "label": "趁解邑危急倾尽全力解围，共抗强秦/强晋",
          "desc": "生死豪赌，若胜则威震三晋！",
          "effects": {
            "jieyi_relation": 40,
            "prestige": 45,
            "spawn_crisis": "superpower_transit"
          }
        }
      ]
    },
    {
      "id": "EVT_CRI_11",
      "category": "crisis",
      "era_gen": [
        2,
        3
      ],
      "title": "筑城立邑·万民版筑风潮",
      "trigger": {
        "ready_to_build_city": true,
        "once": true
      },
      "desc": "人力、财粮、矿木商路与家宰武官工师四大条件俱全！夯土城垣拔地而起，双土阙南门初成，四方行商与百里乡聚纷纷望风来贺！",
      "choices": [
        {
          "label": "大飨三军与筑城民夫，正式建邑立市！",
          "desc": "主邑跃升 T4 独立小国，威望直冲宗室重振！",
          "effects": {
            "grain": -120,
            "wealth": -100,
            "wood": -80,
            "upgrade_to_city": true,
            "prestige": 120,
            "stability": 15
          }
        }
      ]
    },
    {
      "id": "EVT_CRI_12",
      "category": "crisis",
      "era_gen": [
        3
      ],
      "title": "【Demo 终局】东赴洛邑·请命于王",
      "trigger": {
        "is_city_state": true,
        "min_prestige": 450,
        "once": true
      },
      "desc": "我族历三代经营，终在晋南河东夯土立国、据矿通盐、威服诸乡！宗老奉上那尊历经风雨的周室残鼎，请主君遣使东赴洛邑朝见周天子，请赐正式国号封爵，开启春秋争霸新章！",
      "choices": [
        {
          "label": "遣使奉鼎东赴洛邑，重振姬姓宗庙！（达成 Demo 完美通关）",
          "desc": "触发「河东新主」终局结算，可继续自由沙盘游玩",
          "effects": {
            "trigger_victory": "royal_charter",
            "prestige": 100
          }
        },
        {
          "label": "礼崩乐坏，何须天子虚名？自立为河东霸主！（达成霸道通关）",
          "desc": "触发「河东霸主」终局结算，可继续自由沙盘游玩",
          "effects": {
            "trigger_victory": "hegemon_rise",
            "prestige": 80
          }
        }
      ]
    }
  ],
  "chronicleNodes": [
    {
      "id": "HIST_730_JIN_STRIFE",
      "category": "chronicle",
      "chronicleScheduled": true,
      "yearBce": 730,
      "minYear": 1,
      "maxYear": 2,
      "preferredSeason": 0,
      "triggerDay": 16,
      "targetId": "cap_jieyi",
      "badge": "开局风声",
      "urgency": "info",
      "forecastTitle": "【前 730 年】晋室相争与河东流民",
      "forecastTiming": "第 1 年 · 公元前 730 年（开局风声）",
      "historySummary": "昭侯封桓叔于曲沃后，翼城晋室与曲沃支宗倾轧日甚，失土小宗与避乱流民沿汾涑官道南迁寻地立村。",
      "title": "【纪年 · 前 730 年】晋室相争与河东流民",
      "desc": "公元前 730 年，翼城晋侯与曲沃支宗积怨日深，失土小宗、逃役农夫与工匠纷纷沿汾涑官道南下河东，探询可托庇立业之乡社。",
      "choices": [
        {
          "label": "沿官道立栅施粥，收容河东失土流民",
          "desc": "实补壮口（+4 外姓户），威望 +12，另招一队流民南来",
          "effects": {
            "grain": -50,
            "salt": -8,
            "ext_households": 4,
            "prestige": 12,
            "chronicleAction": "jin_strife_refugees"
          }
        },
        {
          "label": "致礼解邑并严稽河渡流亡，守境自保",
          "desc": "交好解邑（+12好感），略得过渡税币（+25财/+6威望）",
          "effects": {
            "wealth": 25,
            "jieyi_relation": 12,
            "prestige": 6,
            "chronicleAction": "jin_strife_jieyi"
          }
        },
        {
          "label": "专择避乱工师与耕吏入坞传艺",
          "desc": "以钱粟招徕巧匠（+65 科研点、+35 木石）",
          "effects": {
            "wealth": -40,
            "tech_pts": 65,
            "wood": 35,
            "prestige": 5,
            "chronicleAction": "jin_strife_craftsmen"
          }
        }
      ]
    },
    {
      "id": "HIST_724_ZHUANGBO_SLAYS_XIAOHU",
      "category": "chronicle",
      "chronicleScheduled": true,
      "yearBce": 724,
      "minYear": 7,
      "maxYear": 9,
      "preferredSeason": 0,
      "triggerDay": 18,
      "targetId": "cap_yi",
      "badge": "庄伯伐翼",
      "urgency": "warn",
      "forecastTitle": "【前 724 年】曲沃庄伯伐翼 · 弑晋孝侯",
      "forecastTiming": "第 7 年 · 公元前 724 年（庄伯首次大举攻翼）",
      "historySummary": "《史记·晋世家》：晋孝侯十五年（前724年），曲沃庄伯弑其君晋孝侯于翼；晋人攻庄伯，庄伯复入曲沃，晋人复立孝侯子郄为君，是为鄂侯。",
      "title": "【纪年 · 前 724 年】曲沃庄伯伐翼 · 弑晋孝侯",
      "desc": "公元前 724 年，曲沃庄伯趁翼城宗室虚弱挥师北上，大破翼城近郊！翼城旧贵誓死不服、急遣使者求援河东，曲沃亦暗派行人试探我宗意向。",
      "altPlayerInvolvedTitle": "【纪年 · 前 724 年】曲沃再起兵锋 · 翼城余震",
      "altPlayerInvolvedDesc": "公元前 724 年，曲沃庄伯欲效先父旧谋北图晋宗，然河东局势已因我宗崛起而生变。翼曲使者并至，皆望我宗表明立场。",
      "choices": [
        {
          "label": "输粮助翼、声援晋室大宗，遏止庄伯擅兵",
          "desc": "翼城免于本轮失血、好感 +25、威望 +16（曲沃好感 -20）",
          "effects": {
            "grain": -80,
            "prestige": 16,
            "chronicleAction": "y724_aid_yi"
          }
        },
        {
          "label": "暗通曲沃庄伯、供其军资，坐视翼城失血",
          "desc": "获军需酬金 +70 财，曲沃好感 +25（翼城好感 -20 且动荡加剧）",
          "effects": {
            "grain": -45,
            "wealth": 70,
            "prestige": 6,
            "chronicleAction": "y724_side_quwo"
          }
        },
        {
          "label": "严守疆界中立观变，广纳翼城避乱流民",
          "desc": "翼曲按史实拉锯、晋人复立鄂侯；我宗收容流民 +3 外姓户、稳定 +3",
          "effects": {
            "stability": 3,
            "ext_households": 3,
            "chronicleAction": "y724_neutral"
          }
        }
      ]
    },
    {
      "id": "HIST_718_QUWO_ATTACKS_YI",
      "category": "chronicle",
      "chronicleScheduled": true,
      "yearBce": 718,
      "minYear": 13,
      "maxYear": 15,
      "preferredSeason": 0,
      "triggerDay": 20,
      "targetId": "cap_yi",
      "badge": "纪年战云",
      "urgency": "warn",
      "forecastTitle": "【前 718 年】曲沃伐翼与周室介入",
      "forecastTiming": "第 13 年 · 公元前 718 年（曲沃庄伯伐翼 · 周室干预）",
      "historySummary": "《左传·隐公五年》：曲沃庄伯以郑、邢伐翼，周桓王使尹氏、武氏助翼侯，翼侯奔随；后虢公伐曲沃而立哀侯于翼。",
      "title": "【纪年 · 前 718 年】曲沃伐翼与周室介入",
      "desc": "公元前 718 年，曲沃大举兵围翼城，周桓王命尹氏、武氏并合随邑、虢公之力东来介入！翼曲双宗激战震动晋南官道，我宗须定应付之策。",
      "altPlayerInvolvedTitle": "【纪年 · 前 718 年】周使东临 · 晋室双宗余波",
      "altPlayerInvolvedDesc": "公元前 718 年，本该曲沃伐翼，然我宗已早一步经营翼曲重地！周室使者东来审度河东名分，四方邑镇皆观我方表态。",
      "choices": [
        {
          "label": "输粟响应周室与翼城旧都，共拒曲沃擅兵",
          "desc": "翼城/解邑好感大增，获周礼威望 +22（曲沃怨望）",
          "effects": {
            "grain": -110,
            "salt": -12,
            "prestige": 22,
            "jieyi_relation": 15,
            "chronicleAction": "y718_aid_yi"
          }
        },
        {
          "label": "暗遣商旅通好曲沃，开放河东转运军需",
          "desc": "大赚军需重利 +95 财，曲沃好感大增（翼城降好感）",
          "effects": {
            "grain": -60,
            "wealth": 95,
            "prestige": 8,
            "chronicleAction": "y718_side_quwo"
          }
        },
        {
          "label": "闭守汾涑渡口中立观战，兼收散卒技工",
          "desc": "保全安定（+6稳定）并缴获散兵技工与铜材",
          "effects": {
            "stability": 6,
            "tech_pts": 50,
            "metal": 10,
            "chronicleAction": "y718_neutral"
          }
        }
      ]
    },
    {
      "id": "HIST_705_WUGONG_KILLS_XIAOZI",
      "category": "chronicle",
      "chronicleScheduled": true,
      "yearBce": 705,
      "minYear": 26,
      "maxYear": 28,
      "preferredSeason": 1,
      "triggerDay": 15,
      "targetId": "cap_yi",
      "badge": "武公崛起",
      "urgency": "warn",
      "forecastTitle": "【前 705 年】曲沃武公诱杀小子侯 · 周室渐衰",
      "forecastTiming": "第 26 年 · 公元前 705 年（中兴翼城最后窗口）",
      "historySummary": "《左传·桓公七年》：曲沃武公诱晋小子侯杀之，周桓王虽再命虢仲立晋侯缗于翼，然王室威权日衰，晋大宗元气已难复振。",
      "title": "【纪年 · 前 705 年】曲沃武公诱杀小子侯 · 周室渐衰",
      "desc": "公元前 705 年，曲沃武公称雄晋南，诱杀翼城小子侯！周室虽再遣虢仲复立晋侯缗，然天子威权已大不如前。若欲保翼城大宗中兴，此乃最后良机；若欲顺势结交新主，亦在今朝。",
      "altPlayerInvolvedTitle": "【纪年 · 前 705 年】曲沃武公遣使议盟",
      "altPlayerInvolvedDesc": "公元前 705 年，曲沃武公威震汾涑，然见我宗雄踞河东，特遣重使前来商议翼曲未来归属。",
      "choices": [
        {
          "label": "会盟诸姬、倾力援翼，力挽晋室大宗狂澜",
          "desc": "翼城宗室动荡 -1 层、好感 +30、威望 +25（大幅提升翼城中兴可能）",
          "effects": {
            "grain": -130,
            "wealth": -60,
            "prestige": 25,
            "chronicleAction": "y705_aid_yi"
          }
        },
        {
          "label": "与曲沃武公密约瓜分晋南，断绝王室北援",
          "desc": "周室干涉度大降、曲沃好感 +30、获赠财货 +110（加速曲沃代翼）",
          "effects": {
            "wealth": 110,
            "prestige": 10,
            "chronicleAction": "y705_side_quwo"
          }
        },
        {
          "label": "按兵不动、静观晋侯缗勉力支撑",
          "desc": "翼城再历失血与动荡升级，我宗稳步蓄力（+55 科研、+4 稳定）",
          "effects": {
            "stability": 4,
            "tech_pts": 55,
            "chronicleAction": "y705_neutral"
          }
        }
      ]
    },
    {
      "id": "HIST_704_RUI_STRIFE",
      "category": "chronicle",
      "chronicleScheduled": true,
      "yearBce": 704,
      "minYear": 27,
      "maxYear": 29,
      "preferredSeason": 0,
      "triggerDay": 12,
      "targetId": "town_rui",
      "badge": "河西纪年",
      "urgency": "warn",
      "historySummary": "芮伯万遭逐，秦使与芮邑争取河西诸津。",
      "title": "【纪年 · 前 704 年】芮伯万之乱与秦涉河西",
      "desc": "芮伯万为母所逐，秦使自彭衙东来，蒲津商旅惴惴。河西来使请我宗表态。",
      "altPlayerInvolvedTitle": "【前 704 年 · 芮伯之乱】河西易主后的来使",
      "altPlayerInvolvedDesc": "我宗已介入河西，芮、秦来使改至我方辖地议渡，原有领地归属照旧。",
      "choices": [
        {
          "label": "暗助芮邑守渡",
          "desc": "芮邦好感 +25，并护送蒲津商旅",
          "effects": {
            "chronicleAction": "y704_aid_rui"
          }
        },
        {
          "label": "与彭衙秦使市马通商",
          "desc": "秦方好感 +15、财 +90",
          "effects": {
            "wealth": 90,
            "chronicleAction": "y704_trade_qin"
          }
        },
        {
          "label": "广收河西避乱宗族",
          "desc": "外姓 +4 户",
          "effects": {
            "ext_households": 4,
            "chronicleAction": "y704_refugees"
          }
        }
      ]
    },
    {
      "id": "HIST_679_QUWO_UNIFIES_JIN",
      "category": "chronicle",
      "chronicleScheduled": true,
      "yearBce": 679,
      "minYear": 52,
      "maxYear": 54,
      "preferredSeason": 1,
      "triggerDay": 15,
      "targetId": "cap_yi",
      "badge": "晋鼎重定",
      "urgency": "warn",
      "forecastTitle": "【前 679 年】曲沃代翼 · 武公受命为晋侯",
      "forecastTiming": "第 52 年 · 公元前 679 年（曲沃并翼）",
      "historySummary": "前 679—前 678 年曲沃武公克翼并献宝器于周釐王，获命一军为晋侯，历时六十余年之曲沃代翼至此成局。",
      "title": "【纪年 · 前 679 年】曲沃代翼 · 武公受命为晋侯",
      "desc": "晋室内争终见分晓！曲沃军势北上收束翼城与故绛残部，周釐王亦遣使东来赐命。晋国正朔新定，河东商路与邻邦格局随之一变。",
      "altPlayerInvolvedTitle": "【纪年 · 前 679 年】周釐王遣使东巡 · 晋南名分重议",
      "altPlayerInvolvedDesc": "时至公元前 679 年，河东雄强已非昔比！周天子使者渡河东来查验晋南诸城邑版籍，我宗正当趁势确立宗主威仪。",
      "choices": [
        {
          "label": "奉璧贺礼通好新晋侯，换取绛曲商道畅行",
          "desc": "破财修好，稳固北方商渡往来",
          "effects": {
            "wealth": -80,
            "prestige": 18,
            "chronicleAction": "y679_unify_accept"
          }
        },
        {
          "label": "增筑栅垒重申自治之约，不随新侯号令",
          "desc": "稳守自治本宗威望 +12、稳定 +4",
          "effects": {
            "stability": 4,
            "prestige": 12,
            "chronicleAction": "y679_unify_defy"
          }
        }
      ]
    },
    {
      "id": "HIST_661_GENG_HUO_WEI",
      "category": "chronicle",
      "chronicleScheduled": true,
      "yearBce": 661,
      "minYear": 70,
      "maxYear": 71,
      "preferredSeason": 0,
      "triggerDay": 15,
      "targetId": "town_huo",
      "badge": "拓疆战端",
      "urgency": "warn",
      "forecastTitle": "【前 661 年】晋灭耿・霍・魏",
      "forecastTiming": "第 70 年 · 公元前 661 年（晋作二军扩境）",
      "historySummary": "《左传·闵公元年》：晋侯作二军，公将上军，太子申生将下军，以灭耿、灭霍、灭魏，拓土直抵河曲诸渡。",
      "title": "【纪年 · 前 661 年】晋灭耿・霍・魏",
      "desc": "公元前 661 年，晋室作二军四出拓境！河曲耿城、霍太山麓霍邑与南滨魏邑同受兵锋威胁，汾北与黄河沿线商道骤然改观。",
      "altPlayerInvolvedTitle": "【纪年 · 前 661 年】晋军图河曲 · 耿霍魏旧地风云",
      "altPlayerInvolvedDesc": "公元前 661 年晋师扩军图谋耿、霍、魏诸渡，因我宗早已涉足河曲或霍南要地，战守与商渡归属全系我方抉择！",
      "choices": [
        {
          "label": "趁乱开通三邑余市，广购河东盐帛财货",
          "desc": "财货 +120、池盐 +18，AI 所辖未灭之耿霍魏按史并入晋（不触玩家领地）",
          "effects": {
            "wealth": 120,
            "salt": 18,
            "prestige": 12,
            "chronicleAction": "y661_jin_annex"
          }
        },
        {
          "label": "大开坞门接纳耿霍魏逃难宗族与工匠",
          "desc": "耗粟 80 获 +4 外姓户、+60 科研点、+20 威望",
          "effects": {
            "grain": -80,
            "ext_households": 4,
            "tech_pts": 60,
            "prestige": 20,
            "chronicleAction": "y661_shelter"
          }
        },
        {
          "label": "遣军援护仍存之耿霍魏友邦，阻晋并吞",
          "desc": "须军略 ≥ 5：护持未降 AI 友邑免遭吞并，获大威望与友邦死忠",
          "req": {
            "stat": "military",
            "min": 5
          },
          "effects": {
            "grain": -90,
            "prestige": 28,
            "chronicleAction": "y661_protect"
          }
        }
      ]
    },
    {
      "id": "HIST_660_DONGSHAN_GAOLUO",
      "category": "chronicle",
      "chronicleScheduled": true,
      "yearBce": 660,
      "minYear": 71,
      "maxYear": 72,
      "preferredSeason": 2,
      "triggerDay": 12,
      "targetId": "v_taihang_east",
      "badge": "东山告警",
      "urgency": "info",
      "forecastTitle": "【前 660 年】东山皋落氏之役",
      "forecastTiming": "第 71 年 · 公元前 660 年（太行西麓东山战事）",
      "historySummary": "《左传·闵公二年》：晋侯使太子申生伐东山皋落氏，太行西麓与东山山地部族冲突激化。",
      "title": "【纪年 · 前 660 年】东山皋落氏之役",
      "desc": "太行西麓壶关口与沁西峪传出号角连营！晋师偏将进逼东山山地游猎部，东山诸帐戒备四出，太行山麓木石铜铁商队改道西行。",
      "choices": [
        {
          "label": "高价兜售干粮、趁乱低收太行木石与铜材",
          "desc": "木石 +90、铜 +16、威望 +8，暂缓东山游骑西袭",
          "effects": {
            "wealth": -65,
            "wood": 90,
            "metal": 16,
            "prestige": 8,
            "chronicleAction": "y660_gaoluo_trade"
          }
        },
        {
          "label": "增戍东缘隘口与村寨，严防游骑西溢",
          "desc": "安定 +4、威望 +10，逼退东山游骑骚扰",
          "effects": {
            "stability": 4,
            "prestige": 10,
            "chronicleAction": "y660_gaoluo_guard"
          }
        }
      ]
    },
    {
      "id": "HIST_658_BORROW_PATH_1",
      "category": "chronicle",
      "chronicleScheduled": true,
      "yearBce": 658,
      "minYear": 73,
      "maxYear": 75,
      "preferredSeason": 0,
      "triggerDay": 15,
      "targetId": "v_maojin",
      "badge": "假途前哨",
      "urgency": "danger",
      "forecastTitle": "【前 658 年】虞坂初借道 · 克下阳",
      "forecastTiming": "第 73 年 · 公元前 658 年（《左传·僖公二年》）",
      "historySummary": "《左传·僖公二年》：晋荀息请以屈产之乘、垂棘之璧假道于虞以伐虢，晋师出虞坂遂灭下阳。",
      "title": "【纪年 · 前 658 年】虞坂初借道 · 克下阳",
      "desc": "公元前 658 年，晋使荀息载「垂棘之璧、屈产之乘」南出中条，请假道于虞以伐虢！大军矛头直指虞坂南渡与虢北咽喉「下阳·茅津邑」，大河渡口商路骤紧！",
      "altPlayerInvolvedTitle": "【纪年 · 前 658 年】晋使假道虞坂 · 诸渡权衡",
      "altPlayerInvolvedDesc": "公元前 658 年，晋师以璧马求通虞坂南下伐虢；因我宗已掌控虞坂要冲或下阳渡口，是否放行过境、重税抑或助虞守险，尽在我宗一念！",
      "choices": [
        {
          "label": "礼迎晋使过境，趁机揽运军需",
          "desc": "获财 +150、池盐 +20。晋方获准借道，出兵攻取下阳，战果依实际交战结算。",
          "effects": {
            "wealth": 150,
            "salt": 20,
            "prestige": 10,
            "chronicleAction": "y658_borrowed"
          }
        },
        {
          "label": "闭虞坂古道、遣信急警虞虢加固下阳防务",
          "desc": "威望 +24、稳定 +4，虞虢好感 +25，晋好感 −25。晋师此次未获借道。",
          "effects": {
            "grain": -80,
            "stability": 4,
            "prestige": 24,
            "chronicleAction": "y658_blocked"
          }
        },
        {
          "label": "借过境战云对南渡商旅抽重关渡税",
          "desc": "获池盐 +35、财 +75，威望 −6。晋方借道进军下阳。",
          "effects": {
            "salt": 35,
            "wealth": 75,
            "prestige": -6,
            "chronicleAction": "y658_taxed"
          }
        }
      ]
    },
    {
      "id": "HIST_655_BORROW_PATH_2",
      "category": "chronicle",
      "chronicleScheduled": true,
      "yearBce": 655,
      "minYear": 76,
      "maxYear": 78,
      "preferredSeason": 2,
      "triggerDay": 15,
      "targetId": "town_guo",
      "badge": "虞虢倾覆",
      "urgency": "danger",
      "forecastTitle": "【前 655 年】虞坂再借道 · 灭虢执虞",
      "forecastTiming": "第 76 年 · 公元前 655 年（《左传·僖公五年》）",
      "historySummary": "《左传·僖公五年》：晋复假道于虞以伐虢，宫之奇谏「辅车相依，唇亡齿寒」而不听；冬晋灭虢，遂袭虞，执虞公。",
      "title": "【纪年 · 前 655 年】虞坂再借道 · 灭虢执虞",
      "desc": "公元前 655 年，晋军再度叩关虞坂直逼上阳北邑（虢）！宫之奇泣谏「辅车相依，唇亡齿寒」，然危局已成，大河南北渡口秩序即将彻底改写！",
      "altPlayerInvolvedTitle": "【纪年 · 前 655 年】虞坂再兵动 · 南渡霸业终局",
      "altPlayerInvolvedDesc": "公元前 655 年，晋师复至中条南麓图谋虢虞。我宗既立足近甸或握重镇，合纵保虞虢抑或乘势分润南岸商渡，便在今冬！",
      "choices": [
        {
          "label": "准晋出兵，承接南渡军需",
          "desc": "财 +190、铜 +30、威望 +22。晋师出兵伐虢，是否转攻虞邑取决于前次战果与此次攻城。",
          "effects": {
            "wealth": 190,
            "metal": 30,
            "prestige": 22,
            "chronicleAction": "y655_fall"
          }
        },
        {
          "label": "广纳虢虞南渡避难官吏与工匠，趁势壮大宗邑",
          "desc": "耗粮 100，获 +6 外姓户、+90 科研点、+26 威望。若虢失守，还可能出现南渡流民。",
          "effects": {
            "grain": -100,
            "ext_households": 6,
            "tech_pts": 90,
            "prestige": 26,
            "chronicleAction": "y655_refugees"
          }
        },
        {
          "label": "亲率轻步扼守虞坂险隘，拒晋复假道保全虞虢",
          "desc": "须军略 ≥ 5。获威望 +36、稳定 +5，双方获得用兵宣称，晋军此次未获借道。",
          "req": {
            "stat": "military",
            "min": 5
          },
          "effects": {
            "grain": -110,
            "prestige": 36,
            "stability": 5,
            "chronicleAction": "y655_defended"
          }
        }
      ]
    },
    {
      "id": "HIST_651_JIN_SUCCESSION",
      "category": "chronicle",
      "chronicleScheduled": true,
      "yearBce": 651,
      "minYear": 80,
      "maxYear": 82,
      "preferredSeason": 1,
      "triggerDay": 15,
      "targetId": "cap_yi",
      "badge": "霸局更迭",
      "urgency": "info",
      "forecastTitle": "【前 651 年】献公卒与晋室嗣乱",
      "forecastTiming": "第 80–81 年 · 公元前 651—前 650 年（嗣位变局 · Demo 纪年尾声）",
      "historySummary": "前 651 年晋献公卒，骊姬之乱余波引发诸公子争嗣与群公子出奔渡河，秦晋交涉与中原争霸由此开启。",
      "title": "【纪年 · 前 651 年】献公卒与晋室嗣乱",
      "desc": "公元前 651 至前 650 年，晋公室嗣位骤生剧变，夷吾、重耳等诸公子与从臣纷纷出奔求援！河东诸渡舟楫往来不绝，七十年大势至此开启新章。",
      "choices": [
        {
          "label": "资送出奔公子与从贤渡河，厚结他年外援",
          "desc": "财 -90 / 粮 -70 → 威望 +35、科研点 +80",
          "effects": {
            "wealth": -90,
            "grain": -70,
            "prestige": 35,
            "tech_pts": 80,
            "chronicleAction": "y651_aid_princes"
          }
        },
        {
          "label": "闭守黄河诸津以观其变，厚殖守御之备",
          "desc": "池盐 +22、稳定 +8、威望 +18",
          "effects": {
            "salt": 22,
            "stability": 8,
            "prestige": 18,
            "chronicleAction": "y651_guard_ferries"
          }
        }
      ]
    },
    {
      "id": "HIST_649_QUANRONG_LUOYI",
      "category": "chronicle",
      "chronicleScheduled": true,
      "yearBce": 649,
      "minYear": 82,
      "maxYear": 84,
      "preferredSeason": 0,
      "triggerDay": 12,
      "targetId": "cap_luoyi",
      "badge": "勤王诏",
      "urgency": "warn",
      "historySummary": "以周室蒙难与晋人勤王、受赐河内南阳之田为历史原型。",
      "title": "【纪年 · 前 649 年】犬戎犯洛邑与天子勤王诏",
      "desc": "渭南戎骑逼近洛邑，周天子传诏诸侯勤王。河内温、怀、原、攒茅可随救驾功次受锡。",
      "altPlayerInvolvedTitle": "【勤王诏】河内易主与王城告急",
      "altPlayerInvolvedDesc": "我宗已涉足河内或王畿西缘。天子仍请协守洛邑，锡田以周室尚有治权之邑为限。",
      "choices": [
        {
          "label": "挥师勤王破戎，护持天子东都",
          "desc": "军略 ≥5 可即解围，否则须在 90 日内实兵击败寇周劲旅。成功获赐河内田、周室好感 +50、威望 +60",
          "effects": {
            "chronicleAction": "y649_relieve"
          }
        },
        {
          "label": "输粟助饷，遣使遥援王师",
          "desc": "粮 −120、财 −80。周室好感 +25、威望 +25、礼乐科研 +80",
          "effects": {
            "grain": -120,
            "wealth": -80,
            "tech_pts": 80,
            "chronicleAction": "y649_supply"
          }
        },
        {
          "label": "坐观王室疲敝，严守大河渡口",
          "desc": "王城西畿受损。周室好感 −15、威望 −10，犬戎乘势起兵",
          "effects": {
            "chronicleAction": "y649_ignore"
          }
        }
      ]
    },
    {
      "id": "HIST_645_HANYUAN",
      "category": "chronicle",
      "chronicleScheduled": true,
      "yearBce": 645,
      "minYear": 86,
      "maxYear": 88,
      "preferredSeason": 2,
      "triggerDay": 12,
      "targetId": "v_hanyuan",
      "badge": "河西纪年",
      "urgency": "warn",
      "historySummary": "晋秦交兵于河西韩原，黄河诸津成为辎重与商旅要冲。",
      "title": "【纪年 · 前 645 年】韩原之战风云 · 晋秦初会大河",
      "desc": "少梁韩原烽起，秦晋辎重临津待发。蒲津、临晋商人请定关市与守御之策。",
      "altPlayerInvolvedTitle": "【韩原烽火】我方诸津面对秦晋来军",
      "altPlayerInvolvedDesc": "我宗已经控制涉事城邑或韩原。秦、晋改请我方表态，关津与辖邑仍由我方守备。",
      "choices": [
        {
          "label": "开放蒲津、临晋军需市集",
          "desc": "财 +140、盐 +25",
          "effects": {
            "wealth": 140,
            "salt": 25,
            "chronicleAction": "y645_market"
          }
        },
        {
          "label": "增调渡口防务，护持商旅",
          "desc": "护航一年，稳定 +5",
          "effects": {
            "stability": 5,
            "chronicleAction": "y645_guard"
          }
        },
        {
          "label": "押注援秦",
          "desc": "向晋邦取得 360 日宣称，秦方好感 +20、威望 +25",
          "effects": {
            "chronicleAction": "y645_aid_qin"
          }
        },
        {
          "label": "押注援晋",
          "desc": "向秦方取得 360 日宣称，晋方好感 +20、威望 +25",
          "effects": {
            "chronicleAction": "y645_aid_jin"
          }
        }
      ]
    },
    {
      "id": "HIST_641_QIN_ANNEX_LIANG_RUI",
      "category": "chronicle",
      "chronicleScheduled": true,
      "yearBce": 641,
      "minYear": 90,
      "maxYear": 92,
      "preferredSeason": 0,
      "triggerDay": 12,
      "targetId": "town_liang",
      "badge": "河西纪年",
      "urgency": "warn",
      "historySummary": "梁伯好土功而民溃，秦于前 641—640 年并吞梁、芮。",
      "title": "【纪年 · 前 641 年】梁伯好土功 · 秦并梁芮",
      "desc": "梁伯土功不休，梁芮溃民赴大河。秦戍将营车东出，试探我宗是否渡河相拒。",
      "altPlayerInvolvedTitle": "【梁芮之变】秦使问河西余地",
      "altPlayerInvolvedDesc": "河西已有我方辖邑。秦的接管仅限仍归梁、芮之地，我方可庇护余邑或安置溃民。",
      "choices": [
        {
          "label": "坐视秦东进，开启大河重市",
          "desc": "尚属梁芮的城邑入秦，财 +160、铜铁 +20",
          "effects": {
            "wealth": 160,
            "metal": 20,
            "chronicleAction": "y641_accept"
          }
        },
        {
          "label": "渡河抗秦，护芮梁为外藩",
          "desc": "军略 ≥5。存续梁芮归附，和秦互获 540 日宣称",
          "effects": {
            "chronicleAction": "y641_defend"
          },
          "req": {
            "stat": "military",
            "min": 5
          }
        },
        {
          "label": "开蒲津、汾口接纳梁芮百工",
          "desc": "耗 100 粮。外姓 +6 户、科研 +120、木石 +80，梁芮余邑入秦",
          "effects": {
            "grain": -100,
            "ext_households": 6,
            "tech_pts": 120,
            "wood": 80,
            "chronicleAction": "y641_refugees"
          }
        }
      ]
    }
  ]
};
