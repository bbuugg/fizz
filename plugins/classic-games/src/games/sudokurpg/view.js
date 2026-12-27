/** 静态原生节点；事件绑定在 index.js 中，不使用 HTML 字符串解析。 */
export default [
  [
    "header",
    {
      "class": "topbar"
    },
    [
      [
        "div",
        {
          "class": "topbar-inner"
        },
        [
          [
            "div",
            {
              "class": "topbar-right"
            },
            [
              [
                "button",
                {
                  "type": "button",
                  "class": "top-btn on",
                  "id": "soundBtn"
                },
                [
                  "🔊 音效"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "top-btn",
                  "id": "newRunBtn"
                },
                [
                  "↻ 新冒险"
                ]
              ]
            ]
          ]
        ]
      ]
    ]
  ],
  [
    "main",
    {
      "class": "stage-wrap"
    },
    [
      [
        "div",
        {
          "class": "rpg-layout"
        },
        [
          [
            "section",
            {
              "class": "rpg-card"
            },
            [
              [
                "div",
                {
                  "class": "floor-row"
                },
                [
                  [
                    "span",
                    {
                      "class": "floor-badge",
                      "id": "stageEl"
                    },
                    [
                      "🏰 地牢第 1 层"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "diff-tag",
                      "id": "diffEl"
                    },
                    [
                      "入门 · 36 空格"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "arena",
                  "id": "arena"
                },
                [
                  [
                    "div",
                    {
                      "class": "fighter",
                      "id": "heroBox"
                    },
                    [
                      [
                        "span",
                        {
                          "class": "shield-tag",
                          "id": "shieldTag",
                          "style": "display:none;"
                        },
                        [
                          "🛡️ 护盾"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "sprite",
                          "id": "heroSprite"
                        },
                        [
                          "🧙‍♂️"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "f-name"
                        },
                        [
                          "数独勇者 ",
                          [
                            "span",
                            {
                              "id": "heroLvEl",
                              "style": "color:#fde047;"
                            },
                            [
                              "Lv.1"
                            ]
                          ]
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "f-sub"
                        },
                        [
                          "攻 ",
                          [
                            "b",
                            {
                              "id": "atkInline"
                            },
                            [
                              "18"
                            ]
                          ],
                          " · 防 ",
                          [
                            "b",
                            {
                              "id": "defInline"
                            },
                            [
                              "5"
                            ]
                          ]
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "bar-wrap"
                        },
                        [
                          [
                            "div",
                            {
                              "class": "bar-fill hp-hero",
                              "id": "heroHpBar",
                              "style": "width:100%;"
                            },
                            []
                          ]
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "bar-txt",
                          "id": "heroHpTxt"
                        },
                        [
                          "HP 120 / 120"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "bar-wrap",
                          "style": "margin-top:4px;"
                        },
                        [
                          [
                            "div",
                            {
                              "class": "bar-fill mp-hero",
                              "id": "heroMpBar",
                              "style": "width:50%;"
                            },
                            []
                          ]
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "bar-txt",
                          "id": "heroMpTxt"
                        },
                        [
                          "MP 50 / 100"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "vs-col"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "vs-txt"
                        },
                        [
                          "VS"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "combo-badge",
                          "id": "comboEl"
                        },
                        [
                          "0 连击"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "fighter",
                      "id": "bossBox"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "sprite",
                          "id": "bossSprite"
                        },
                        [
                          "🟢"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "f-name",
                          "id": "bossName"
                        },
                        [
                          "史莱姆之王"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "f-sub"
                        },
                        [
                          "反击 ",
                          [
                            "b",
                            {
                              "id": "bossAtkEl",
                              "style": "color:#f87171;"
                            },
                            [
                              "18"
                            ]
                          ],
                          " · ",
                          [
                            "span",
                            {
                              "class": "weak-pill",
                              "id": "weakNumEl"
                            },
                            [
                              "🎯 弱点: 7"
                            ]
                          ]
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "bar-wrap"
                        },
                        [
                          [
                            "div",
                            {
                              "class": "bar-fill hp-boss",
                              "id": "bossHpBar",
                              "style": "width:100%;"
                            },
                            []
                          ]
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "bar-txt",
                          "id": "bossHpTxt"
                        },
                        [
                          "剩余 36 格"
                        ]
                      ]
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "run-meta"
                },
                [
                  [
                    "span",
                    {},
                    [
                      "⏱ 本层用时 ",
                      [
                        "b",
                        {
                          "id": "timerEl"
                        },
                        [
                          "00:00"
                        ]
                      ]
                    ]
                  ],
                  [
                    "span",
                    {},
                    [
                      "💥 失误 ",
                      [
                        "b",
                        {
                          "id": "mistakeEl"
                        },
                        [
                          "0"
                        ]
                      ],
                      " 次"
                    ]
                  ],
                  [
                    "span",
                    {},
                    [
                      "🏆 最高连击 ",
                      [
                        "b",
                        {
                          "id": "maxComboEl"
                        },
                        [
                          "0"
                        ]
                      ]
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "hero-stats"
                },
                [
                  [
                    "div",
                    {
                      "class": "hs-box"
                    },
                    [
                      [
                        "span",
                        {},
                        [
                          "🪙 金币"
                        ]
                      ],
                      [
                        "strong",
                        {
                          "id": "goldEl",
                          "style": "color:#fde047;"
                        },
                        [
                          "0"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "hs-box"
                    },
                    [
                      [
                        "span",
                        {},
                        [
                          "✨ 经验"
                        ]
                      ],
                      [
                        "strong",
                        {
                          "id": "expEl",
                          "style": "color:#c084fc;"
                        },
                        [
                          "0/100"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "hs-box"
                    },
                    [
                      [
                        "span",
                        {},
                        [
                          "⚔ 攻击"
                        ]
                      ],
                      [
                        "strong",
                        {
                          "id": "atkEl",
                          "style": "color:#f87171;"
                        },
                        [
                          "18"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "hs-box"
                    },
                    [
                      [
                        "span",
                        {},
                        [
                          "🛡 防御"
                        ]
                      ],
                      [
                        "strong",
                        {
                          "id": "defEl",
                          "style": "color:#60a5fa;"
                        },
                        [
                          "5"
                        ]
                      ]
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "skills-title"
                },
                [
                  [
                    "span",
                    {},
                    [
                      "✨ 勇者技能（Q / E / R 快捷释放）"
                    ]
                  ],
                  [
                    "span",
                    {
                      "style": "color:#fde047;"
                    },
                    [
                      "🎯 填弱点数字 = 2倍打击"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "skills-grid"
                },
                [
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "skill-btn",
                      "id": "skHint"
                    },
                    [
                      [
                        "span",
                        {
                          "class": "sk-ico"
                        },
                        [
                          "🔮"
                        ]
                      ],
                      [
                        "span",
                        {
                          "class": "sk-name"
                        },
                        [
                          "圣光启示 (Q)"
                        ]
                      ],
                      [
                        "span",
                        {
                          "class": "sk-mp"
                        },
                        [
                          "30 MP · 填1格"
                        ]
                      ]
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "skill-btn",
                      "id": "skShield"
                    },
                    [
                      [
                        "span",
                        {
                          "class": "sk-ico"
                        },
                        [
                          "🛡️"
                        ]
                      ],
                      [
                        "span",
                        {
                          "class": "sk-name"
                        },
                        [
                          "圣盾护体 (E)"
                        ]
                      ],
                      [
                        "span",
                        {
                          "class": "sk-mp"
                        },
                        [
                          "25 MP · 免1伤"
                        ]
                      ]
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "skill-btn",
                      "id": "skBolt"
                    },
                    [
                      [
                        "span",
                        {
                          "class": "sk-ico"
                        },
                        [
                          "⚡"
                        ]
                      ],
                      [
                        "span",
                        {
                          "class": "sk-name"
                        },
                        [
                          "连锁雷击 (R)"
                        ]
                      ],
                      [
                        "span",
                        {
                          "class": "sk-mp"
                        },
                        [
                          "55 MP · 填2格"
                        ]
                      ]
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "camp-row"
                },
                [
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "camp-btn",
                      "id": "drinkPotBtn",
                      "style": "border-color:rgba(74,222,128,0.5);background:rgba(22,163,74,0.2);color:#bbf7d0;"
                    },
                    [
                      "🧪 喝药水 (",
                      [
                        "span",
                        {
                          "id": "potCountEl"
                        },
                        [
                          "1"
                        ]
                      ],
                      ") [H]"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "camp-btn",
                      "id": "shopBtn"
                    },
                    [
                      "⛺ 营地铁匠铺"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "battle-log",
                  "id": "battleLog"
                },
                [
                  "选中空格填入正确数字即可斩击怪物！命中 Boss 弱点数字触发 2 倍打击，完成行/列/宫触发 3 倍暴击！"
                ]
              ]
            ]
          ],
          [
            "section",
            {
              "class": "sudoku-card"
            },
            [
              [
                "div",
                {
                  "class": "board-grid",
                  "id": "boardGrid"
                },
                []
              ],
              [
                "div",
                {
                  "class": "pad-tools"
                },
                [
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "mode-pill",
                      "id": "noteModeBtn"
                    },
                    [
                      "✏️ 笔记: 关 (N)"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "mode-pill",
                      "id": "fastModeBtn",
                      "title": "先锁定数字，再连续点击空格快速填入"
                    },
                    [
                      "⚡ 连填: 关 (F)"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "mode-pill",
                      "id": "autoNoteBtn",
                      "title": "自动为所有空格标出合法候选数字"
                    },
                    [
                      "📝 智能候选"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "mode-pill",
                      "id": "eraseBtn"
                    },
                    [
                      "🧹 擦除"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "num-pad",
                  "id": "numPad"
                },
                []
              ]
            ]
          ]
        ]
      ]
    ]
  ],
  [
    "div",
    {
      "class": "modal",
      "id": "modal"
    },
    [
      [
        "div",
        {
          "class": "modal-card"
        },
        [
          [
            "div",
            {
              "class": "modal-hd"
            },
            [
              [
                "h3",
                {
                  "id": "modalTitle"
                },
                [
                  "营地商店"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "close-x",
                  "id": "modalClose"
                },
                [
                  "✕"
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "id": "modalBody"
            },
            []
          ]
        ]
      ]
    ]
  ]
]
