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
          "class": "stage-col"
        },
        [
          [
            "div",
            {
              "class": "game-switch",
              "id": "gameSwitch"
            },
            [
              [
                "button",
                {
                  "type": "button",
                  "class": "switch-btn active",
                  "data-game": "ttt"
                },
                [
                  " 井字棋 ",
                  [
                    "span",
                    {
                      "class": "switch-tag"
                    },
                    [
                      "3×3 落子"
                    ]
                  ]
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "switch-btn",
                  "data-game": "mizi"
                },
                [
                  " 传统米字棋 ",
                  [
                    "span",
                    {
                      "class": "switch-tag"
                    },
                    [
                      "3 子走棋"
                    ]
                  ]
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "status-bar"
            },
            [
              [
                "div",
                {
                  "class": "turn-info"
                },
                [
                  [
                    "span",
                    {
                      "class": "turn-dot",
                      "id": "turnDot"
                    },
                    []
                  ],
                  [
                    "span",
                    {
                      "id": "turnText"
                    },
                    [
                      "红方回合"
                    ]
                  ]
                ]
              ],
              [
                "span",
                {
                  "class": "phase-pill",
                  "id": "phasePill"
                },
                [
                  "落子阶段"
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "board-shell",
              "id": "boardShell"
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
                  "class": "result-overlay",
                  "id": "resultOverlay"
                },
                [
                  [
                    "div",
                    {
                      "class": "result-title",
                      "id": "resultTitle"
                    },
                    [
                      "红方获胜！"
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "result-sub",
                      "id": "resultSub"
                    },
                    [
                      "三子连珠，棋高一着"
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "result-btns"
                    },
                    [
                      [
                        "button",
                        {
                          "type": "button",
                          "class": "btn primary",
                          "id": "againBtn"
                        },
                        [
                          "再来一局"
                        ]
                      ],
                      [
                        "button",
                        {
                          "type": "button",
                          "class": "btn ghost-light",
                          "id": "closeOverlayBtn"
                        },
                        [
                          "查看棋盘"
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
        "aside",
        {
          "class": "side-col"
        },
        [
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
                      "当前战绩"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "id": "resetScoreBtn",
                      "style": "border:none;background:none;color:var(--text-muted);font-size:12px;cursor:pointer;"
                    },
                    [
                      "清零"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "score-grid"
                },
                [
                  [
                    "div",
                    {
                      "class": "score-box p1"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "score-lbl",
                          "id": "scoreLbl1"
                        },
                        [
                          "我方 (红)"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "score-val",
                          "id": "scoreVal1"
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
                      "class": "score-box"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "score-lbl"
                        },
                        [
                          "平局"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "score-val",
                          "id": "scoreValDraw"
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
                      "class": "score-box p2"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "score-lbl",
                          "id": "scoreLbl2"
                        },
                        [
                          "电脑 (蓝)"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "score-val",
                          "id": "scoreVal2"
                        },
                        [
                          "0"
                        ]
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
                      "id": "modeHint"
                    },
                    [
                      "人机模式"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "seg",
                  "id": "playModeSeg"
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
                      "人机对战"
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
                  "id": "aiOpts"
                },
                [
                  [
                    "div",
                    {
                      "class": "seg three",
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
                          "大师"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "seg",
                      "id": "firstSeg"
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
                          "我方先手"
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
                          "电脑先手"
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
                      "class": "btn primary full",
                      "id": "restartBtn"
                    },
                    [
                      "重新开始本局"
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
                    {
                      "id": "ruleTitle"
                    },
                    [
                      "井字棋规则"
                    ]
                  ]
                ]
              ],
              [
                "p",
                {
                  "class": "rule-text",
                  "id": "ruleText"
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
      "class": "toast",
      "id": "toast"
    },
    []
  ]
]
