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
                  "id": "dmgToggleBtn",
                  "title": "在怪物格子上直接显示战损伤害"
                },
                [
                  "👁 显伤: 开"
                ]
              ],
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
                  "id": "restartBtn"
                },
                [
                  "↻ 重玩"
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
          "class": "tower-layout"
        },
        [
          [
            "aside",
            {
              "class": "side-panel"
            },
            [
              [
                "div",
                {
                  "class": "floor-banner"
                },
                [
                  [
                    "span",
                    {
                      "class": "floor-num",
                      "id": "floorNumEl"
                    },
                    [
                      "第 1 层"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "floor-name",
                      "id": "floorNameEl"
                    },
                    [
                      "入口大厅"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "stat-grid"
                },
                [
                  [
                    "div",
                    {
                      "class": "stat-box wide"
                    },
                    [
                      [
                        "span",
                        {
                          "class": "stat-lbl"
                        },
                        [
                          "❤ 生命值 (HP)"
                        ]
                      ],
                      [
                        "span",
                        {
                          "class": "stat-val v-hp",
                          "id": "hpEl"
                        },
                        [
                          "1000"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "stat-box"
                    },
                    [
                      [
                        "span",
                        {
                          "class": "stat-lbl"
                        },
                        [
                          "⚔ 攻击"
                        ]
                      ],
                      [
                        "span",
                        {
                          "class": "stat-val v-atk",
                          "id": "atkEl"
                        },
                        [
                          "12"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "stat-box"
                    },
                    [
                      [
                        "span",
                        {
                          "class": "stat-lbl"
                        },
                        [
                          "🛡 防御"
                        ]
                      ],
                      [
                        "span",
                        {
                          "class": "stat-val v-def",
                          "id": "defEl"
                        },
                        [
                          "10"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "stat-box"
                    },
                    [
                      [
                        "span",
                        {
                          "class": "stat-lbl"
                        },
                        [
                          "🪙 金币"
                        ]
                      ],
                      [
                        "span",
                        {
                          "class": "stat-val v-gold",
                          "id": "goldEl"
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
                      "class": "stat-box"
                    },
                    [
                      [
                        "span",
                        {
                          "class": "stat-lbl"
                        },
                        [
                          "✨ 经验"
                        ]
                      ],
                      [
                        "span",
                        {
                          "class": "stat-val v-exp",
                          "id": "expEl"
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
                  "class": "keys-row"
                },
                [
                  [
                    "div",
                    {
                      "class": "key-card k-y"
                    },
                    [
                      "🔑 黄钥匙",
                      [
                        "span",
                        {
                          "id": "keyYEl"
                        },
                        [
                          "1"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "key-card k-b"
                    },
                    [
                      "🔑 蓝钥匙",
                      [
                        "span",
                        {
                          "id": "keyBEl"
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
                      "class": "key-card k-r"
                    },
                    [
                      "🔑 红钥匙",
                      [
                        "span",
                        {
                          "id": "keyREl"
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
                  "class": "tool-grid"
                },
                [
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "tool-btn",
                      "id": "bookBtn",
                      "title": "查看本层怪物属性与精确战损 (M)"
                    },
                    [
                      "📖 怪物手册"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "tool-btn",
                      "id": "flyBtn",
                      "title": "传送至已到达过的楼层 (F)"
                    },
                    [
                      "🪽 楼层传送"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "tool-btn",
                      "id": "undoBtn",
                      "title": "撤回上一步操作 (Z)"
                    },
                    [
                      "↩ 撤回一步"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "tool-btn",
                      "id": "saveBtn",
                      "title": "手动存档/读档"
                    },
                    [
                      "💾 存 / 读档"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "log-box",
                  "id": "logBox"
                },
                [
                  "欢迎来到魔塔！点击格子或按方向键移动，合理规划打怪、开门与商店升级路线，击败 10 层暗黑魔王！"
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "board-shell"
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
                      "width": "484",
                      "height": "484"
                    },
                    []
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
                                  "标题"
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
              ]
            ]
          ]
        ]
      ],
      [
        "div",
        {
          "class": "dpad"
        },
        [
          [
            "div",
            {},
            []
          ],
          [
            "button",
            {
              "type": "button",
              "data-dir": "up"
            },
            [
              "▲"
            ]
          ],
          [
            "div",
            {},
            []
          ],
          [
            "button",
            {
              "type": "button",
              "data-dir": "left"
            },
            [
              "◀"
            ]
          ],
          [
            "button",
            {
              "type": "button",
              "data-dir": "down"
            },
            [
              "▼"
            ]
          ],
          [
            "button",
            {
              "type": "button",
              "data-dir": "right"
            },
            [
              "▶"
            ]
          ]
        ]
      ],
      [
        "div",
        {
          "class": "key-hint"
        },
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
              "↓"
            ]
          ],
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
              "WASD"
            ]
          ],
          " 或直接点击格子自动寻路 · ",
          [
            "span",
            {
              "class": "kbd"
            },
            [
              "M"
            ]
          ],
          " 怪物手册 · ",
          [
            "span",
            {
              "class": "kbd"
            },
            [
              "F"
            ]
          ],
          " 楼层传送 · ",
          [
            "span",
            {
              "class": "kbd"
            },
            [
              "Z"
            ]
          ],
          " 撤回一步 "
        ]
      ]
    ]
  ]
]
