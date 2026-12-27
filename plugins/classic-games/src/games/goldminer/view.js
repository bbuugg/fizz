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
                  "class": "top-btn active",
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
                  "class": "top-btn",
                  "id": "pauseBtn",
                  "title": "暂停/继续 (P)"
                },
                [
                  "⏸ 暂停"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "top-btn",
                  "id": "restartBtn",
                  "title": "重新开始"
                },
                [
                  "↻ 重来"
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
          "class": "cabinet"
        },
        [
          [
            "div",
            {
              "class": "canvas-box"
            },
            [
              [
                "canvas",
                {
                  "id": "gameCanvas",
                  "width": "900",
                  "height": "620"
                },
                []
              ],
              [
                "div",
                {
                  "class": "overlay show",
                  "id": "startOverlay"
                },
                [
                  [
                    "div",
                    {
                      "class": "panel"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "panel-title"
                        },
                        [
                          "⛏ 黄金矿工"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "panel-sub"
                        },
                        [
                          "4399 经典复刻版 · 把握抓钩摇摆时机，在限时内赚足目标金额过关！"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "legend-grid"
                        },
                        [
                          [
                            "div",
                            {
                              "class": "legend-item"
                            },
                            [
                              [
                                "span",
                                {
                                  "class": "legend-ico"
                                },
                                [
                                  "🪙"
                                ]
                              ],
                              [
                                "div",
                                {},
                                [
                                  [
                                    "strong",
                                    {},
                                    [
                                      "大小金块"
                                    ]
                                  ],
                                  [
                                    "span",
                                    {},
                                    [
                                      "$50 ~ $500"
                                    ]
                                  ]
                                ]
                              ]
                            ]
                          ],
                          [
                            "div",
                            {
                              "class": "legend-item"
                            },
                            [
                              [
                                "span",
                                {
                                  "class": "legend-ico"
                                },
                                [
                                  "💎"
                                ]
                              ],
                              [
                                "div",
                                {},
                                [
                                  [
                                    "strong",
                                    {},
                                    [
                                      "璀璨钻石"
                                    ]
                                  ],
                                  [
                                    "span",
                                    {},
                                    [
                                      "$600 极轻高价"
                                    ]
                                  ]
                                ]
                              ]
                            ]
                          ],
                          [
                            "div",
                            {
                              "class": "legend-item"
                            },
                            [
                              [
                                "span",
                                {
                                  "class": "legend-ico"
                                },
                                [
                                  "🛢️"
                                ]
                              ],
                              [
                                "div",
                                {},
                                [
                                  [
                                    "strong",
                                    {},
                                    [
                                      "TNT 炸药桶"
                                    ]
                                  ],
                                  [
                                    "span",
                                    {},
                                    [
                                      "触碰连环爆破"
                                    ]
                                  ]
                                ]
                              ]
                            ]
                          ],
                          [
                            "div",
                            {
                              "class": "legend-item"
                            },
                            [
                              [
                                "span",
                                {
                                  "class": "legend-ico"
                                },
                                [
                                  "🪨"
                                ]
                              ],
                              [
                                "div",
                                {},
                                [
                                  [
                                    "strong",
                                    {},
                                    [
                                      "沉重石块"
                                    ]
                                  ],
                                  [
                                    "span",
                                    {},
                                    [
                                      "沉重低价慎抓"
                                    ]
                                  ]
                                ]
                              ]
                            ]
                          ],
                          [
                            "div",
                            {
                              "class": "legend-item"
                            },
                            [
                              [
                                "span",
                                {
                                  "class": "legend-ico"
                                },
                                [
                                  "💰"
                                ]
                              ],
                              [
                                "div",
                                {},
                                [
                                  [
                                    "strong",
                                    {},
                                    [
                                      "神秘钱袋"
                                    ]
                                  ],
                                  [
                                    "span",
                                    {},
                                    [
                                      "随机金币/道具"
                                    ]
                                  ]
                                ]
                              ]
                            ]
                          ],
                          [
                            "div",
                            {
                              "class": "legend-item"
                            },
                            [
                              [
                                "span",
                                {
                                  "class": "legend-ico"
                                },
                                [
                                  "🐷"
                                ]
                              ],
                              [
                                "div",
                                {},
                                [
                                  [
                                    "strong",
                                    {},
                                    [
                                      "钻石小猪"
                                    ]
                                  ],
                                  [
                                    "span",
                                    {},
                                    [
                                      "跑动目标高额分"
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
                          "style": "display:flex;align-items:center;justify-content:center;gap:12px;flex-wrap:wrap;"
                        },
                        [
                          [
                            "button",
                            {
                              "type": "button",
                              "class": "primary-btn",
                              "id": "startGameBtn"
                            },
                            [
                              "▶ 开始挖金"
                            ]
                          ],
                          [
                            "span",
                            {
                              "class": "hi-badge",
                              "id": "startHiBadge"
                            },
                            [
                              "历史最高：$0"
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
                  "class": "overlay",
                  "id": "pauseOverlay"
                },
                [
                  [
                    "div",
                    {
                      "class": "panel",
                      "style": "max-width:380px;"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "panel-title",
                          "style": "font-size:26px;"
                        },
                        [
                          "⏸ 游戏暂停"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "panel-sub"
                        },
                        [
                          "矿工正在歇口气，随时可以继续挖掘。"
                        ]
                      ],
                      [
                        "div",
                        {
                          "style": "display:flex;justify-content:center;gap:10px;"
                        },
                        [
                          [
                            "button",
                            {
                              "type": "button",
                              "class": "primary-btn",
                              "id": "resumeBtn"
                            },
                            [
                              "▶ 继续游戏"
                            ]
                          ],
                          [
                            "button",
                            {
                              "type": "button",
                              "class": "secondary-btn",
                              "id": "pauseRestartBtn"
                            },
                            [
                              "重新开始"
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
                  "class": "overlay",
                  "id": "shopOverlay"
                },
                [
                  [
                    "div",
                    {
                      "class": "panel shop-panel"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "shop-header"
                        },
                        [
                          [
                            "div",
                            {
                              "class": "shop-title"
                            },
                            [
                              "🏪 矿工关间商店"
                            ]
                          ],
                          [
                            "div",
                            {
                              "class": "shop-stats"
                            },
                            [
                              [
                                "span",
                                {
                                  "class": "shop-money",
                                  "id": "shopMoney"
                                },
                                [
                                  "金钱：$0"
                                ]
                              ],
                              [
                                "span",
                                {
                                  "class": "shop-next-goal",
                                  "id": "shopNextGoal"
                                },
                                [
                                  "第 2 关目标：$1195"
                                ]
                              ]
                            ]
                          ]
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "shopkeeper-bar"
                        },
                        [
                          [
                            "div",
                            {
                              "class": "shopkeeper-avatar"
                            },
                            [
                              "🤠"
                            ]
                          ],
                          [
                            "div",
                            {
                              "class": "shopkeeper-say",
                              "id": "shopkeeperSay"
                            },
                            [
                              "干得漂亮！欢迎来到矿工商店，点击下方道具即可购买，准备好就进入下一关吧！"
                            ]
                          ]
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "shop-grid",
                          "id": "shopGrid"
                        },
                        []
                      ],
                      [
                        "div",
                        {
                          "class": "shop-footer"
                        },
                        [
                          [
                            "div",
                            {
                              "class": "shop-owned",
                              "id": "shopOwnedText"
                            },
                            [
                              "当前炸药：0 根"
                            ]
                          ],
                          [
                            "button",
                            {
                              "type": "button",
                              "class": "primary-btn",
                              "id": "nextLevelBtn"
                            },
                            [
                              "进入下一关 →"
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
                  "class": "overlay",
                  "id": "gameOverOverlay"
                },
                [
                  [
                    "div",
                    {
                      "class": "panel",
                      "style": "max-width:440px;"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "panel-title",
                          "id": "overTitle"
                        },
                        [
                          "⏰ 未达成目标"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "panel-sub",
                          "id": "overDesc"
                        },
                        [
                          "很遗憾，时间耗尽仍差一点金额就能过关！"
                        ]
                      ],
                      [
                        "div",
                        {
                          "style": "display:flex;justify-content:center;gap:16px;margin-bottom:18px;font-size:15px;font-weight:800;"
                        },
                        [
                          [
                            "span",
                            {
                              "style": "color:#86efac;",
                              "id": "overScore"
                            },
                            [
                              "最终金钱：$0"
                            ]
                          ],
                          [
                            "span",
                            {
                              "style": "color:#fde047;",
                              "id": "overLevel"
                            },
                            [
                              "到达：第 1 关"
                            ]
                          ],
                          [
                            "span",
                            {
                              "style": "color:#93c5fd;",
                              "id": "overBest"
                            },
                            [
                              "最高：$0"
                            ]
                          ]
                        ]
                      ],
                      [
                        "button",
                        {
                          "type": "button",
                          "class": "primary-btn",
                          "id": "retryBtn"
                        },
                        [
                          "↻ 再来一局"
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
          "class": "controls-bar"
        },
        [
          [
            "div",
            {
              "class": "key-hints"
            },
            [
              [
                "span",
                {},
                [
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "↓"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "S"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "Space"
                    ]
                  ],
                  "或点击画面：放钩"
                ]
              ],
              [
                "span",
                {},
                [
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "↑"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "W"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "E"
                    ]
                  ],
                  "：扔炸药炸毁当前抓物"
                ]
              ],
              [
                "span",
                {},
                [
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "P"
                    ]
                  ],
                  "：暂停"
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "touch-actions"
            },
            [
              [
                "button",
                {
                  "type": "button",
                  "class": "act-btn",
                  "id": "dropBtn"
                },
                [
                  "🪝 放钩抓宝"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "act-btn tnt-btn",
                  "id": "dynamiteBtn",
                  "disabled": ""
                },
                [
                  "🧨 扔炸药 (",
                  [
                    "span",
                    {
                      "id": "tntCountBtn"
                    },
                    [
                      "0"
                    ]
                  ],
                  ")"
                ]
              ]
            ]
          ]
        ]
      ]
    ]
  ]
]
