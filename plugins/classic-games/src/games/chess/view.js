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
                  "class": "top-btn",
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
                  "class": "top-btn icon",
                  "id": "themeToggle",
                  "title": "切换日间/夜间模式"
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
    "main",
    {
      "class": "wrap"
    },
    [
      [
        "section",
        {
          "class": "board-col"
        },
        [
          [
            "div",
            {
              "class": "player-bar",
              "id": "topBar"
            },
            [
              [
                "div",
                {
                  "class": "player-left"
                },
                [
                  [
                    "span",
                    {
                      "class": "side-chip b",
                      "id": "topChip"
                    },
                    [
                      "♚"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "player-name",
                      "id": "topName"
                    },
                    [
                      "电脑 AI（黑方）"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "turn-pill",
                      "id": "topTurnPill"
                    },
                    [
                      "思考中..."
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "captured-row",
                  "id": "topCaptured"
                },
                []
              ]
            ]
          ],
          [
            "div",
            {
              "class": "board-frame"
            },
            [
              [
                "div",
                {
                  "class": "board-inner"
                },
                [
                  [
                    "canvas",
                    {
                      "id": "boardCanvas"
                    },
                    []
                  ],
                  [
                    "div",
                    {
                      "class": "promo-modal",
                      "id": "promoModal"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "promo-title"
                        },
                        [
                          "兵已到达底线！选择升变棋子"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "promo-choices",
                          "id": "promoChoices"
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
              "class": "player-bar",
              "id": "botBar"
            },
            [
              [
                "div",
                {
                  "class": "player-left"
                },
                [
                  [
                    "span",
                    {
                      "class": "side-chip w",
                      "id": "botChip"
                    },
                    [
                      "♔"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "player-name",
                      "id": "botName"
                    },
                    [
                      "我方（白方）"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "turn-pill",
                      "id": "botTurnPill"
                    },
                    [
                      "轮到你走"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "captured-row",
                  "id": "botCaptured"
                },
                []
              ]
            ]
          ]
        ]
      ],
      [
        "aside",
        {
          "class": "side-panel"
        },
        [
          [
            "section",
            {
              "class": "card coach-card",
              "id": "coachCard"
            },
            [
              [
                "div",
                {
                  "class": "card-title"
                },
                [
                  [
                    "span",
                    {},
                    [
                      "🎓 新手教学辅助"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "switch-pill on",
                      "id": "assistToggle"
                    },
                    [
                      "辅助已开启"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "coach-body",
                  "id": "coachBody"
                },
                [
                  [
                    "div",
                    {
                      "class": "coach-block opp",
                      "id": "coachOpp"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "coach-tag"
                        },
                        [
                          "📢 局势说明"
                        ]
                      ],
                      [
                        "div",
                        {
                          "id": "coachOppText"
                        },
                        [
                          "国际象棋由白方先走。开局三大原则：占领中心（e4/d4）、尽快出动马和象、尽早王车易位保护国王。"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "coach-block rec",
                      "id": "coachRec"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "coach-tag"
                        },
                        [
                          "💡 推荐你这样走（绿箭头）"
                        ]
                      ],
                      [
                        "div",
                        {
                          "id": "coachRecText"
                        },
                        [
                          "正在分析最佳着法..."
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "coach-acts"
                        },
                        [
                          [
                            "button",
                            {
                              "type": "button",
                              "class": "btn ok-btn",
                              "id": "applyCoachBtn"
                            },
                            [
                              "按推荐走这一步"
                            ]
                          ]
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "coach-block piece",
                      "id": "coachPiece",
                      "style": "display:none;"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "coach-tag",
                          "id": "coachPieceTitle"
                        },
                        [
                          "棋子走法科普"
                        ]
                      ],
                      [
                        "div",
                        {
                          "id": "coachPieceText"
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
            "section",
            {
              "class": "card"
            },
            [
              [
                "div",
                {
                  "class": "card-title"
                },
                [
                  [
                    "span",
                    {},
                    [
                      "对局设置"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "sub",
                      "id": "gameStatus"
                    },
                    [
                      "白方回合"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "seg",
                  "id": "modeSeg"
                },
                [
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "seg-btn active",
                      "data-val": "ai"
                    },
                    [
                      "人机对弈"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "seg-btn",
                      "data-val": "pvp"
                    },
                    [
                      "双人同屏"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "id": "diffWrap"
                },
                [
                  [
                    "div",
                    {
                      "class": "seg four",
                      "id": "diffSeg"
                    },
                    [
                      [
                        "button",
                        {
                          "type": "button",
                          "class": "seg-btn active",
                          "data-val": "1"
                        },
                        [
                          "入门"
                        ]
                      ],
                      [
                        "button",
                        {
                          "type": "button",
                          "class": "seg-btn",
                          "data-val": "2"
                        },
                        [
                          "普通"
                        ]
                      ],
                      [
                        "button",
                        {
                          "type": "button",
                          "class": "seg-btn",
                          "data-val": "3"
                        },
                        [
                          "进阶"
                        ]
                      ],
                      [
                        "button",
                        {
                          "type": "button",
                          "class": "seg-btn",
                          "data-val": "4"
                        },
                        [
                          "大师"
                        ]
                      ]
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "act-grid"
                },
                [
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "btn",
                      "id": "undoBtn",
                      "disabled": ""
                    },
                    [
                      "↶ 悔棋"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "btn",
                      "id": "redoBtn",
                      "disabled": ""
                    },
                    [
                      "↷ 取消悔棋"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "btn",
                      "id": "swapBtn"
                    },
                    [
                      "⇄ 切换黑白"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "btn primary",
                      "id": "newBtn"
                    },
                    [
                      "新开一局"
                    ]
                  ]
                ]
              ]
            ]
          ],
          [
            "section",
            {
              "class": "card"
            },
            [
              [
                "div",
                {
                  "class": "card-title"
                },
                [
                  [
                    "span",
                    {},
                    [
                      "对局棋谱"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "sub",
                      "id": "stepText"
                    },
                    [
                      "第 0 回合"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "moves-box",
                  "id": "movesBox"
                },
                [
                  [
                    "div",
                    {
                      "class": "moves-empty"
                    },
                    [
                      "暂无着法记录"
                    ]
                  ]
                ]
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
      "class": "toast",
      "id": "toast"
    },
    []
  ]
]
