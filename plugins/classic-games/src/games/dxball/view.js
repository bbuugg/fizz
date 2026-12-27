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
                  "id": "pauseBtn"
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
                  "id": "restartBtn"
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
          "class": "hud-bar"
        },
        [
          [
            "div",
            {
              "class": "hud-group"
            },
            [
              [
                "div",
                {
                  "class": "hud-item"
                },
                [
                  [
                    "span",
                    {},
                    [
                      "得分"
                    ]
                  ],
                  [
                    "strong",
                    {
                      "id": "scoreEl"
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
                  "class": "hud-item hi"
                },
                [
                  [
                    "span",
                    {},
                    [
                      "最高"
                    ]
                  ],
                  [
                    "strong",
                    {
                      "id": "hiEl"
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
                  "class": "hud-item"
                },
                [
                  [
                    "span",
                    {},
                    [
                      "关卡"
                    ]
                  ],
                  [
                    "strong",
                    {
                      "id": "levelEl"
                    },
                    [
                      "1 / 10"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "hud-item lives"
                },
                [
                  [
                    "span",
                    {},
                    [
                      "生命"
                    ]
                  ],
                  [
                    "strong",
                    {
                      "id": "livesEl"
                    },
                    [
                      "♥♥♥"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "hud-item"
                },
                [
                  [
                    "span",
                    {},
                    [
                      "操控"
                    ]
                  ],
                  [
                    "strong",
                    {
                      "id": "ctrlModeEl",
                      "style": "color:#a7f3d0;font-size:13px;"
                    },
                    [
                      "🖱 鼠标"
                    ]
                  ]
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "buff-pills",
              "id": "buffPills"
            },
            []
          ]
        ]
      ],
      [
        "div",
        {
          "class": "cabinet"
        },
        [
          [
            "div",
            {
              "class": "canvas-box show-cursor",
              "id": "canvasBox"
            },
            [
              [
                "canvas",
                {
                  "id": "gameCanvas",
                  "width": "800",
                  "height": "560"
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
                        "h2",
                        {},
                        [
                          "⚡ DX-BALL 打砖块"
                        ]
                      ],
                      [
                        "p",
                        {},
                        [
                          "90 年代 PC 经典打砖块复刻 · 10 大像素图案关卡、爆炸砖与金属装甲砖"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "pow-grid"
                        },
                        [
                          [
                            "div",
                            {
                              "class": "pow-card"
                            },
                            [
                              [
                                "strong",
                                {
                                  "style": "color:#f87171;"
                                },
                                [
                                  "🔫 激光炮"
                                ]
                              ],
                              [
                                "span",
                                {},
                                [
                                  "双管激光直射清砖"
                                ]
                              ]
                            ]
                          ],
                          [
                            "div",
                            {
                              "class": "pow-card"
                            },
                            [
                              [
                                "strong",
                                {
                                  "style": "color:#38bdf8;"
                                },
                                [
                                  "✨ 三球分裂"
                                ]
                              ],
                              [
                                "span",
                                {},
                                [
                                  "所有弹球一分为三"
                                ]
                              ]
                            ]
                          ],
                          [
                            "div",
                            {
                              "class": "pow-card"
                            },
                            [
                              [
                                "strong",
                                {
                                  "style": "color:#4ade80;"
                                },
                                [
                                  "↔ 加长挡板"
                                ]
                              ],
                              [
                                "span",
                                {},
                                [
                                  "大幅加宽接球面积"
                                ]
                              ]
                            ]
                          ],
                          [
                            "div",
                            {
                              "class": "pow-card"
                            },
                            [
                              [
                                "strong",
                                {
                                  "style": "color:#c084fc;"
                                },
                                [
                                  "🧲 磁铁球"
                                ]
                              ],
                              [
                                "span",
                                {},
                                [
                                  "接球吸附精准瞄准"
                                ]
                              ]
                            ]
                          ],
                          [
                            "div",
                            {
                              "class": "pow-card"
                            },
                            [
                              [
                                "strong",
                                {
                                  "style": "color:#fb923c;"
                                },
                                [
                                  "🔥 火球穿透"
                                ]
                              ],
                              [
                                "span",
                                {},
                                [
                                  "烈焰穿透不反弹"
                                ]
                              ]
                            ]
                          ],
                          [
                            "div",
                            {
                              "class": "pow-card"
                            },
                            [
                              [
                                "strong",
                                {
                                  "style": "color:#f472b6;"
                                },
                                [
                                  "♥ 额外生命"
                                ]
                              ],
                              [
                                "span",
                                {},
                                [
                                  "生命值 +1（上限5）"
                                ]
                              ]
                            ]
                          ]
                        ]
                      ],
                      [
                        "button",
                        {
                          "type": "button",
                          "class": "primary-btn",
                          "id": "startBtn"
                        },
                        [
                          "▶ 开始游戏"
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
                  "id": "overOverlay"
                },
                [
                  [
                    "div",
                    {
                      "class": "panel",
                      "style": "max-width:420px;"
                    },
                    [
                      [
                        "h2",
                        {
                          "id": "overTitle"
                        },
                        [
                          "GAME OVER"
                        ]
                      ],
                      [
                        "p",
                        {
                          "id": "overDesc"
                        },
                        [
                          "本局得分 0，到达第 1 关"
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
          "class": "key-bar"
        },
        [
          [
            "span",
            {},
            [
              "🖱 鼠标与 ⌨ 键盘 ",
              [
                "span",
                {
                  "class": "kbd"
                },
                [
                  "←"
                ]
              ],
              [
                "span",
                {
                  "class": "kbd"
                },
                [
                  "→"
                ]
              ],
              " / ",
              [
                "span",
                {
                  "class": "kbd"
                },
                [
                  "A"
                ]
              ],
              [
                "span",
                {
                  "class": "kbd"
                },
                [
                  "D"
                ]
              ],
              " 可随时互相接管（防误触、不瞬移）"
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
                  "左键"
                ]
              ],
              " / ",
              [
                "span",
                {
                  "class": "kbd"
                },
                [
                  "Space"
                ]
              ],
              " 发球或发射激光 · ",
              [
                "span",
                {
                  "class": "kbd"
                },
                [
                  "P"
                ]
              ],
              " 暂停"
            ]
          ]
        ]
      ],
      [
        "div",
        {
          "class": "mobile-fire"
        },
        [
          [
            "button",
            {
              "type": "button",
              "id": "mActionBtn"
            },
            [
              "🚀 发球 / 发射激光"
            ]
          ]
        ]
      ]
    ]
  ]
]
