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
                  "id": "soundBtn",
                  "title": "开关音效"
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
                      "class": "side-chip black",
                      "id": "topChip"
                    },
                    [
                      "將"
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
                      "class": "check-banner",
                      "id": "checkBanner"
                    },
                    [
                      "将军"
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
                      "class": "side-chip red",
                      "id": "botChip"
                    },
                    [
                      "帥"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "player-name",
                      "id": "botName"
                    },
                    [
                      "我方（红方）"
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
              "class": "card",
              "id": "setupCard"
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
                      "自定义棋局（摆棋模式）"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "sub"
                    },
                    [
                      "点击棋盘落子/移除"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "setup-tip"
                },
                [
                  "长按托盘棋子可显示所有可放位置；长按棋盘上已有棋子可查看可放位置并自由移动。"
                ]
              ],
              [
                "div",
                {
                  "class": "palette-group-lbl"
                },
                [
                  "红方棋子"
                ]
              ],
              [
                "div",
                {
                  "class": "palette",
                  "id": "redPalette"
                },
                []
              ],
              [
                "div",
                {
                  "class": "palette-group-lbl"
                },
                [
                  "黑方棋子"
                ]
              ],
              [
                "div",
                {
                  "class": "palette",
                  "id": "blackPalette"
                },
                []
              ],
              [
                "div",
                {
                  "class": "preset-row"
                },
                [
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "preset-chip",
                      "data-preset": "standard"
                    },
                    [
                      "标准开局"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "preset-chip",
                      "data-preset": "clear"
                    },
                    [
                      "清空棋盘"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "preset-chip",
                      "data-preset": "kings"
                    },
                    [
                      "仅留将帅"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "preset-chip",
                      "data-preset": "mhp"
                    },
                    [
                      "残局·马后炮"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "preset-chip",
                      "data-preset": "scc"
                    },
                    [
                      "残局·双车错"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "palette-group-lbl"
                },
                [
                  "开局设置"
                ]
              ],
              [
                "div",
                {
                  "class": "seg",
                  "id": "setupColorSeg"
                },
                [
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "seg-btn active",
                      "data-val": "r"
                    },
                    [
                      "我方执红"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "seg-btn",
                      "data-val": "b"
                    },
                    [
                      "我方执黑"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "seg",
                  "id": "setupFirstSeg"
                },
                [
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "seg-btn active",
                      "data-val": "me"
                    },
                    [
                      "我方先手"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "seg-btn",
                      "data-val": "opp"
                    },
                    [
                      "对方先手"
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
                      "class": "btn primary",
                      "id": "startCustomBtn"
                    },
                    [
                      "开始对局"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "btn",
                      "id": "cancelSetupBtn"
                    },
                    [
                      "退出摆棋"
                    ]
                  ]
                ]
              ]
            ]
          ],
          [
            "section",
            {
              "class": "card",
              "id": "ctrlCard"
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
                      "id": "gameStatusText"
                    },
                    [
                      "对局进行中"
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
                          "class": "seg-btn",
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
                          "class": "seg-btn active",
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
                      "id": "swapColorBtn"
                    },
                    [
                      "⇄ 切换红黑"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "btn",
                      "id": "hintBtn"
                    },
                    [
                      "💡 走法提示"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "btn gold",
                      "id": "enterSetupBtn"
                    },
                    [
                      "⚙ 自定义棋局"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "btn primary",
                      "id": "newGameBtn"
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
                      "id": "stepCountText"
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
