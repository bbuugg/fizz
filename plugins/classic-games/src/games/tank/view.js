/** 静态原生节点；事件绑定在 index.js 中，不使用 HTML 字符串解析。 */
export default [
  [
    "div",
    {
      "class": "app-container"
    },
    [
      [
        "main",
        {
          "class": "game-panel"
        },
        [
          [
            "div",
            {
              "class": "screen-wrapper crt",
              "id": "screenWrapper"
            },
            [
              [
                "canvas",
                {
                  "id": "gameCanvas",
                  "width": "832",
                  "height": "832"
                },
                []
              ],
              [
                "div",
                {
                  "class": "canvas-overlay",
                  "id": "menuOverlay"
                },
                [
                  [
                    "div",
                    {
                      "class": "overlay-title",
                      "style": "letter-spacing: 2px;"
                    },
                    [
                      "选择游戏模式"
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "overlay-menu"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "menu-item",
                          "id": "resumeMenuItem",
                          "style": "display: none; border-color: #ffcc00; background: linear-gradient(90deg, rgba(255, 204, 0, 0.25) 0%, transparent 100%);"
                        },
                        [
                          [
                            "span",
                            {
                              "style": "color: #ffcc00; font-weight: bold;"
                            },
                            [
                              "⚡ 恢复上次战局 (STAGE ",
                              [
                                "span",
                                {
                                  "id": "resumeStageNum"
                                },
                                [
                                  "01"
                                ]
                              ],
                              ")"
                            ]
                          ],
                          [
                            "span",
                            {
                              "class": "hotkey",
                              "style": "color: #ffcc00;"
                            },
                            [
                              "R KEY"
                            ]
                          ]
                        ],
                        {
                          "click": 0
                        }
                      ],
                      [
                        "div",
                        {
                          "class": "menu-item active"
                        },
                        [
                          [
                            "span",
                            {},
                            [
                              "单人突击战 (1P)"
                            ]
                          ],
                          [
                            "span",
                            {
                              "class": "hotkey"
                            },
                            [
                              "ENTER"
                            ]
                          ]
                        ],
                        {
                          "click": 1
                        }
                      ],
                      [
                        "div",
                        {
                          "class": "menu-item"
                        },
                        [
                          [
                            "span",
                            {},
                            [
                              "双人合作战 (2P)"
                            ]
                          ],
                          [
                            "span",
                            {
                              "class": "hotkey"
                            },
                            [
                              "SHIFT"
                            ]
                          ]
                        ],
                        {
                          "click": 2
                        }
                      ],
                      [
                        "div",
                        {
                          "class": "menu-item"
                        },
                        [
                          [
                            "span",
                            {},
                            [
                              "自定义地图工坊"
                            ]
                          ],
                          [
                            "span",
                            {
                              "class": "hotkey"
                            },
                            [
                              "M KEY"
                            ]
                          ]
                        ],
                        {
                          "click": 3
                        }
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "style": "margin-top: 25px; font-size: 0.75rem; color: #666; font-family: var(--font-retro); line-height: 1.6;"
                    },
                    [
                      " WASD / 方向键控制坦克移动",
                      [
                        "br",
                        {},
                        []
                      ],
                      " 空格 / CTRL 发射炮弹 "
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "canvas-overlay",
                  "id": "gameOverOverlay",
                  "style": "display: none; background: rgba(255, 0, 60, 0.2);"
                },
                [
                  [
                    "div",
                    {
                      "class": "overlay-title",
                      "style": "color: var(--accent); text-shadow: 0 0 15px var(--accent-glow); font-family: var(--font-retro); font-size: 2rem;"
                    },
                    [
                      "GAME OVER"
                    ]
                  ],
                  [
                    "p",
                    {
                      "id": "gameOverSubtitle",
                      "style": "margin-bottom: 20px; font-size: 1.1rem; color: #fff; font-weight: bold;"
                    },
                    [
                      "终战时刻，基地已沦陷！"
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "overlay-menu"
                    },
                    [
                      [
                        "button",
                        {
                          "class": "btn btn-accent btn-block",
                          "type": "button"
                        },
                        [
                          "重新出征"
                        ],
                        {
                          "click": 4
                        }
                      ],
                      [
                        "button",
                        {
                          "class": "btn btn-block",
                          "type": "button"
                        },
                        [
                          "返回主菜单"
                        ],
                        {
                          "click": 5
                        }
                      ]
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "canvas-overlay",
                  "id": "ngPlusOverlay",
                  "style": "display: none; background: rgba(0, 50, 120, 0.85);"
                },
                [
                  [
                    "div",
                    {
                      "class": "overlay-title",
                      "style": "color: #ffcc00; text-shadow: 0 0 20px rgba(255,204,0,0.8); font-family: var(--font-retro); font-size: 1.6rem;"
                    },
                    [
                      "🏆 全战区制覇达成！"
                    ]
                  ],
                  [
                    "p",
                    {
                      "style": "margin: 15px 0; font-size: 1rem; color: #ccc; line-height: 1.6; text-align: center;"
                    },
                    [
                      " 恭喜您通关全部 30 个战区！",
                      [
                        "br",
                        {},
                        []
                      ],
                      " 是否开启",
                      [
                        "span",
                        {
                          "style": "color:#ff3b30;font-weight:bold;"
                        },
                        [
                          " 二周目（New Game+）"
                        ]
                      ],
                      "？",
                      [
                        "br",
                        {},
                        []
                      ],
                      [
                        "span",
                        {
                          "style": "font-size:0.85rem;color:#ffaa00;"
                        },
                        [
                          "⚠ 二周目将重置进度，但敌军数量更多、刷新更快！"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "overlay-menu",
                      "style": "gap: 12px;"
                    },
                    [
                      [
                        "button",
                        {
                          "class": "btn btn-accent btn-block",
                          "style": "font-size:1.1rem;",
                          "type": "button"
                        },
                        [
                          "🔥 开启二周目挑战"
                        ],
                        {
                          "click": 6
                        }
                      ],
                      [
                        "button",
                        {
                          "class": "btn btn-block",
                          "style": "font-size:1rem;",
                          "type": "button"
                        },
                        [
                          "继续当前难度自由游玩"
                        ],
                        {
                          "click": 7
                        }
                      ]
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "canvas-overlay",
                  "id": "scoreOverlay",
                  "style": "display: none; justify-content: flex-start; overflow-y: auto;"
                },
                [
                  [
                    "div",
                    {
                      "class": "overlay-title",
                      "id": "scoreTitle",
                      "style": "color: #ffcc00; text-shadow: 0 0 10px rgba(255,204,0,0.5); font-size: 1.4rem;"
                    },
                    [
                      "STAGE 1 通关统计"
                    ]
                  ],
                  [
                    "div",
                    {
                      "style": "width: 100%; margin: 10px 0; font-family: var(--font-retro); font-size: 0.8rem; border-bottom: 1px dashed rgba(255,255,255,0.2); padding-bottom: 8px;"
                    },
                    [
                      [
                        "span",
                        {
                          "style": "color: #888;"
                        },
                        [
                          "PLAYER 1 得分: "
                        ]
                      ],
                      [
                        "span",
                        {
                          "id": "tallyP1Score",
                          "style": "color: #00f2fe;"
                        },
                        [
                          "00000"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "id": "tallyP2ScoreContainer",
                      "style": "width: 100%; margin-bottom: 15px; font-family: var(--font-retro); font-size: 0.8rem; border-bottom: 1px dashed rgba(255,255,255,0.2); padding-bottom: 8px; display: none;"
                    },
                    [
                      [
                        "span",
                        {
                          "style": "color: #888;"
                        },
                        [
                          "PLAYER 2 得分: "
                        ]
                      ],
                      [
                        "span",
                        {
                          "id": "tallyP2Score",
                          "style": "color: #00ff66;"
                        },
                        [
                          "00000"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "id": "tallyList",
                      "style": "width: 100%; display: flex; flex-direction: column; gap: 12px; font-family: var(--font-retro); font-size: 1.1rem; line-height: 1.4;"
                    },
                    []
                  ],
                  [
                    "div",
                    {
                      "style": "margin-top: 25px; display: flex; gap: 15px; width: 100%;"
                    },
                    [
                      [
                        "button",
                        {
                          "class": "btn btn-block",
                          "style": "border-color: #ffcc00; color: #ffcc00; background: rgba(255, 204, 0, 0.05);",
                          "type": "button"
                        },
                        [
                          "进入下一战区"
                        ],
                        {
                          "click": 8
                        }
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
              "class": "mobile-controls-layer"
            },
            [
              [
                "div",
                {
                  "class": "mobile-layout"
                },
                [
                  [
                    "div",
                    {
                      "class": "joystick-container",
                      "id": "joyContainer"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "joystick-button joy-up",
                          "id": "btnJoyUp"
                        },
                        [
                          "▲"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "joystick-button joy-left",
                          "id": "btnJoyLeft"
                        },
                        [
                          "◀"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "joystick-button joy-center"
                        },
                        []
                      ],
                      [
                        "div",
                        {
                          "class": "joystick-button joy-right",
                          "id": "btnJoyRight"
                        },
                        [
                          "▶"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "joystick-button joy-down",
                          "id": "btnJoyDown"
                        },
                        [
                          "▼"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "mobile-action-buttons"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "btn-shoot-mobile",
                          "id": "btnJoyFire"
                        },
                        [
                          "FIRE"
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
              "id": "stagePicker"
            },
            [
              [
                "div",
                {
                  "class": "sp-title"
                },
                [
                  "⬡ 战区进度图谱 — 点击已通关战区可重新突击"
                ]
              ],
              [
                "div",
                {
                  "class": "sp-grid",
                  "id": "spGrid"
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
          "class": "sidebar"
        },
        [
          [
            "section",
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
                  " HUD 战况监测 ",
                  [
                    "span",
                    {
                      "id": "gameModeText"
                    },
                    [
                      "1P 单人模式"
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
                      "class": "stat-card level-card"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "stat-label"
                        },
                        [
                          "当前战区"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "stat-value retro",
                          "id": "hudStage"
                        },
                        [
                          "STAGE 01"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "stat-card"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "stat-label"
                        },
                        [
                          "最高得分"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "stat-value retro",
                          "id": "hudHighScore",
                          "style": "color: #ff007f;"
                        },
                        [
                          "00000"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "stat-card"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "stat-label"
                        },
                        [
                          "P1 剩余生命"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "stat-value",
                          "id": "hudP1Lives"
                        },
                        [
                          "❤❤❤"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "stat-card p2-card",
                      "id": "hudP2Container",
                      "style": "opacity: 0.3;"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "stat-label"
                        },
                        [
                          "P2 剩余生命"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "stat-value",
                          "id": "hudP2Lives"
                        },
                        [
                          "---"
                        ]
                      ]
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "stat-label",
                  "style": "margin-bottom: 8px;"
                },
                [
                  "剩余敌军坦克波次 (",
                  [
                    "span",
                    {
                      "id": "enemyCount"
                    },
                    [
                      "20"
                    ]
                  ],
                  "/20)"
                ]
              ],
              [
                "div",
                {
                  "class": "enemy-status-grid",
                  "id": "enemyStatusGrid"
                },
                []
              ],
              [
                "div",
                {
                  "class": "powerup-tickers",
                  "id": "powerupTickers"
                },
                []
              ]
            ]
          ],
          [
            "section",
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
                  "核心显示 & 音画控制"
                ]
              ],
              [
                "div",
                {
                  "class": "option-group"
                },
                [
                  [
                    "div",
                    {
                      "class": "option-row"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "option-label"
                        },
                        [
                          "视觉风格渲染"
                        ]
                      ],
                      [
                        "select",
                        {
                          "class": "option-select",
                          "id": "skinSelector"
                        },
                        [
                          [
                            "option",
                            {
                              "value": "neon"
                            },
                            [
                              "赛博霓虹 (Cyber Neon)"
                            ]
                          ],
                          [
                            "option",
                            {
                              "value": "classic"
                            },
                            [
                              "街机像素 (NES Classic)"
                            ]
                          ],
                          [
                            "option",
                            {
                              "value": "minimal"
                            },
                            [
                              "极简扁平 (Chroma Flat)"
                            ]
                          ]
                        ],
                        {
                          "change": 9
                        }
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "option-row"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "option-label"
                        },
                        [
                          "战区演进速度"
                        ]
                      ],
                      [
                        "select",
                        {
                          "class": "option-select",
                          "id": "speedSelector"
                        },
                        [
                          [
                            "option",
                            {
                              "value": "0.5"
                            },
                            [
                              "0.5x (慢动作)"
                            ]
                          ],
                          [
                            "option",
                            {
                              "value": "1.0",
                              "selected": ""
                            },
                            [
                              "1.0x (原版速度)"
                            ]
                          ],
                          [
                            "option",
                            {
                              "value": "1.5"
                            },
                            [
                              "1.5x (急速冲锋)"
                            ]
                          ],
                          [
                            "option",
                            {
                              "value": "2.0"
                            },
                            [
                              "2.0x (赛博狂飙)"
                            ]
                          ]
                        ],
                        {
                          "change": 10
                        }
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "option-row"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "option-label"
                        },
                        [
                          "CRT 模拟电子管阴极屏"
                        ]
                      ],
                      [
                        "select",
                        {
                          "class": "option-select"
                        },
                        [
                          [
                            "option",
                            {
                              "value": "on"
                            },
                            [
                              "启用模拟 (推荐)"
                            ]
                          ],
                          [
                            "option",
                            {
                              "value": "off"
                            },
                            [
                              "禁用滤镜"
                            ]
                          ]
                        ],
                        {
                          "change": 11
                        }
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "option-row",
                      "style": "flex-direction: column; align-items: flex-start; gap: 8px;"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "option-label"
                        },
                        [
                          "合成音效量 (Web Audio API)"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "volume-container"
                        },
                        [
                          [
                            "span",
                            {
                              "style": "font-size: 12px;"
                            },
                            [
                              "🔈"
                            ]
                          ],
                          [
                            "input",
                            {
                              "type": "range",
                              "class": "volume-slider",
                              "id": "volumeControl",
                              "min": "0",
                              "max": "1",
                              "step": "0.05",
                              "value": "0.4"
                            },
                            [],
                            {
                              "input": 12
                            }
                          ],
                          [
                            "span",
                            {
                              "id": "volumeVal",
                              "style": "font-size: 11px; width: 25px; font-family: monospace;"
                            },
                            [
                              "40%"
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
                  "class": "btn-group"
                },
                [
                  [
                    "button",
                    {
                      "class": "btn btn-accent",
                      "id": "pauseBtn",
                      "type": "button"
                    },
                    [
                      "暂停战局"
                    ],
                    {
                      "click": 13
                    }
                  ],
                  [
                    "button",
                    {
                      "class": "btn",
                      "type": "button"
                    },
                    [
                      "地图工坊"
                    ],
                    {
                      "click": 14
                    }
                  ]
                ]
              ]
            ]
          ],
          [
            "section",
            {
              "class": "panel",
              "id": "editorPanel",
              "style": "display: none; border-color: #ffaa00;"
            },
            [
              [
                "div",
                {
                  "class": "panel-title",
                  "style": "color: #ffaa00;"
                },
                [
                  " 地图工坊控制台 ",
                  [
                    "span",
                    {},
                    [
                      "EDIT MODE"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "editor-palette"
                },
                [
                  [
                    "div",
                    {
                      "class": "palette-cell active",
                      "id": "pal-brick-cell"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "palette-icon pal-brick"
                        },
                        []
                      ],
                      [
                        "span",
                        {},
                        [
                          "砖墙"
                        ]
                      ]
                    ],
                    {
                      "click": 15
                    }
                  ],
                  [
                    "div",
                    {
                      "class": "palette-cell",
                      "id": "pal-steel-cell"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "palette-icon pal-steel"
                        },
                        []
                      ],
                      [
                        "span",
                        {},
                        [
                          "钢墙"
                        ]
                      ]
                    ],
                    {
                      "click": 16
                    }
                  ],
                  [
                    "div",
                    {
                      "class": "palette-cell",
                      "id": "pal-water-cell"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "palette-icon pal-water"
                        },
                        []
                      ],
                      [
                        "span",
                        {},
                        [
                          "水流"
                        ]
                      ]
                    ],
                    {
                      "click": 17
                    }
                  ],
                  [
                    "div",
                    {
                      "class": "palette-cell",
                      "id": "pal-grass-cell"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "palette-icon pal-grass"
                        },
                        []
                      ],
                      [
                        "span",
                        {},
                        [
                          "丛林"
                        ]
                      ]
                    ],
                    {
                      "click": 18
                    }
                  ],
                  [
                    "div",
                    {
                      "class": "palette-cell",
                      "id": "pal-ice-cell"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "palette-icon pal-ice"
                        },
                        []
                      ],
                      [
                        "span",
                        {},
                        [
                          "冰面"
                        ]
                      ]
                    ],
                    {
                      "click": 19
                    }
                  ],
                  [
                    "div",
                    {
                      "class": "palette-cell",
                      "id": "pal-base-cell"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "palette-icon pal-base"
                        },
                        []
                      ],
                      [
                        "span",
                        {},
                        [
                          "老巢"
                        ]
                      ]
                    ],
                    {
                      "click": 20
                    }
                  ],
                  [
                    "div",
                    {
                      "class": "palette-cell",
                      "id": "pal-erase-cell"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "palette-icon pal-erase"
                        },
                        []
                      ],
                      [
                        "span",
                        {},
                        [
                          "擦除"
                        ]
                      ]
                    ],
                    {
                      "click": 21
                    }
                  ],
                  [
                    "div",
                    {
                      "class": "palette-cell",
                      "id": "pal-clear-cell"
                    },
                    [
                      [
                        "div",
                        {
                          "class": "palette-icon",
                          "style": "background:#444; border-radius:50%; display:flex; align-items:center; justify-content:center; color:#fff; font-size:12px; font-weight:bold;"
                        },
                        [
                          "C"
                        ]
                      ],
                      [
                        "span",
                        {},
                        [
                          "清空"
                        ]
                      ]
                    ],
                    {
                      "click": 22
                    }
                  ]
                ]
              ],
              [
                "div",
                {
                  "style": "font-size: 0.8rem; margin-bottom: 12px; color: #ffcc00; line-height: 1.4;"
                },
                [
                  [
                    "strong",
                    {},
                    [
                      "操作说明:"
                    ]
                  ],
                  " 选中笔刷后，在游戏画面上",
                  [
                    "strong",
                    {},
                    [
                      "点击或拖拽"
                    ]
                  ],
                  "进行绘制。编辑完成后，可直接发起试玩。 "
                ]
              ],
              [
                "div",
                {
                  "class": "btn-group",
                  "style": "grid-template-columns: repeat(2, 1fr);"
                },
                [
                  [
                    "button",
                    {
                      "class": "btn btn-block",
                      "style": "border-color: #ffaa00; color: #ffaa00; background: rgba(255, 170, 0, 0.05);",
                      "type": "button"
                    },
                    [
                      "▶ 试玩当前关卡"
                    ],
                    {
                      "click": 23
                    }
                  ],
                  [
                    "button",
                    {
                      "class": "btn editor-io-btn",
                      "type": "button"
                    },
                    [
                      "导出地图数据"
                    ],
                    {
                      "click": 24
                    }
                  ],
                  [
                    "button",
                    {
                      "class": "btn editor-io-btn",
                      "type": "button"
                    },
                    [
                      "导入地图数据"
                    ],
                    {
                      "click": 25
                    }
                  ],
                  [
                    "button",
                    {
                      "class": "btn btn-accent btn-block",
                      "type": "button"
                    },
                    [
                      "退出编辑器"
                    ],
                    {
                      "click": 26
                    }
                  ]
                ]
              ],
              [
                "div",
                {
                  "id": "editorIoBox",
                  "style": "display: none; margin-top: 15px;"
                },
                [
                  [
                    "textarea",
                    {
                      "class": "custom-import-input",
                      "id": "editorExportArea",
                      "readonly": "",
                      "rows": "3"
                    },
                    [],
                    {
                      "click": 27
                    }
                  ],
                  [
                    "div",
                    {
                      "style": "font-size: 10px; color: #888;"
                    },
                    [
                      "已自动复制到剪贴板，可粘贴分享给好友。"
                    ]
                  ]
                ]
              ]
            ]
          ],
          [
            "section",
            {
              "class": "panel help-panel",
              "style": "padding: 12px; margin-bottom: 15px;"
            },
            [
              [
                "div",
                {
                  "class": "btn-group"
                },
                [
                  [
                    "button",
                    {
                      "class": "btn",
                      "style": "border-color: var(--primary); color: var(--primary); background: rgba(0, 242, 254, 0.05); font-weight: bold;",
                      "type": "button"
                    },
                    [
                      "📋 元素图谱"
                    ],
                    {
                      "click": 28
                    }
                  ],
                  [
                    "button",
                    {
                      "class": "btn",
                      "style": "border-color: #f97316; color: #f97316; background: rgba(249, 115, 22, 0.05); font-weight: bold;",
                      "type": "button"
                    },
                    [
                      "💾 数据管理"
                    ],
                    {
                      "click": 29
                    }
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
      "id": "legendModal",
      "class": "modal-overlay"
    },
    [
      [
        "div",
        {
          "class": "modal-content",
          "style": "max-width: 480px; width: 90%;"
        },
        [
          [
            "div",
            {
              "class": "modal-header"
            },
            [
              [
                "h3",
                {
                  "class": "modal-title",
                  "style": "color: var(--primary); margin: 0; display: flex; align-items: center; gap: 8px; font-size: 1.1rem;"
                },
                [
                  [
                    "span",
                    {},
                    [
                      "📋"
                    ]
                  ],
                  [
                    "span",
                    {},
                    [
                      "战斗元素图谱"
                    ]
                  ]
                ]
              ],
              [
                "button",
                {
                  "class": "modal-close",
                  "type": "button"
                },
                [
                  "×"
                ],
                {
                  "click": 31
                }
              ]
            ]
          ],
          [
            "div",
            {
              "class": "modal-body",
              "style": "max-height: 60vh; overflow-y: auto; padding-right: 5px;"
            },
            [
              [
                "div",
                {
                  "style": "font-size: 0.8rem; color: #fff; margin-top: 5px; margin-bottom: 8px; font-weight: bold; border-left: 3px solid var(--primary); padding-left: 6px;"
                },
                [
                  "地形与建筑"
                ]
              ],
              [
                "div",
                {
                  "class": "help-grid",
                  "style": "margin-bottom: 15px;"
                },
                [
                  [
                    "div",
                    {
                      "class": "help-item"
                    },
                    [
                      [
                        "canvas",
                        {
                          "class": "help-canvas",
                          "id": "legend-brick",
                          "width": "32",
                          "height": "32"
                        },
                        []
                      ],
                      [
                        "span",
                        {},
                        [
                          "砖墙 (可摧毁)"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "help-item"
                    },
                    [
                      [
                        "canvas",
                        {
                          "class": "help-canvas",
                          "id": "legend-steel",
                          "width": "32",
                          "height": "32"
                        },
                        []
                      ],
                      [
                        "span",
                        {},
                        [
                          "钢墙 (重弹可破)"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "help-item"
                    },
                    [
                      [
                        "canvas",
                        {
                          "class": "help-canvas",
                          "id": "legend-water",
                          "width": "32",
                          "height": "32"
                        },
                        []
                      ],
                      [
                        "span",
                        {},
                        [
                          "水流 (阻挡履带)"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "help-item"
                    },
                    [
                      [
                        "canvas",
                        {
                          "class": "help-canvas",
                          "id": "legend-grass",
                          "width": "32",
                          "height": "32"
                        },
                        []
                      ],
                      [
                        "span",
                        {},
                        [
                          "丛林 (隐匿战车)"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "help-item"
                    },
                    [
                      [
                        "canvas",
                        {
                          "class": "help-canvas",
                          "id": "legend-ice",
                          "width": "32",
                          "height": "32"
                        },
                        []
                      ],
                      [
                        "span",
                        {},
                        [
                          "冰面 (行走滑移)"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "help-item"
                    },
                    [
                      [
                        "canvas",
                        {
                          "class": "help-canvas",
                          "id": "legend-base",
                          "width": "32",
                          "height": "32"
                        },
                        []
                      ],
                      [
                        "span",
                        {},
                        [
                          "老巢 (存亡所系)"
                        ]
                      ]
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "style": "font-size: 0.8rem; color: #fff; margin-top: 15px; margin-bottom: 8px; font-weight: bold; border-left: 3px solid #ffcc00; padding-left: 6px;"
                },
                [
                  "战备道具"
                ]
              ],
              [
                "div",
                {
                  "class": "help-grid"
                },
                [
                  [
                    "div",
                    {
                      "class": "help-item",
                      "title": "火力升阶：主炮升级，提升射速与炮弹威力。二次拾取触发【终极过载】：直升满级火力并附赠无敌护盾"
                    },
                    [
                      [
                        "canvas",
                        {
                          "class": "help-canvas",
                          "id": "legend-p-star",
                          "width": "32",
                          "height": "32"
                        },
                        []
                      ],
                      [
                        "span",
                        {},
                        [
                          "主炮升阶 (火力)"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "help-item",
                      "title": "超能护盾：获得无敌防护罩，免受敌方伤害"
                    },
                    [
                      [
                        "canvas",
                        {
                          "class": "help-canvas",
                          "id": "legend-p-shield",
                          "width": "32",
                          "height": "32"
                        },
                        []
                      ],
                      [
                        "span",
                        {},
                        [
                          "超能护盾 (无敌)"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "help-item",
                      "title": "战术核爆：瞬间摧毁当前屏幕上的所有敌方战车"
                    },
                    [
                      [
                        "canvas",
                        {
                          "class": "help-canvas",
                          "id": "legend-p-bomb",
                          "width": "32",
                          "height": "32"
                        },
                        []
                      ],
                      [
                        "span",
                        {},
                        [
                          "战术核爆 (秒杀)"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "help-item",
                      "title": "基地加固：修复基地围墙并暂时变为坚固钢砖，过期后恢复为砖墙"
                    },
                    [
                      [
                        "canvas",
                        {
                          "class": "help-canvas",
                          "id": "legend-p-shovel",
                          "width": "32",
                          "height": "32"
                        },
                        []
                      ],
                      [
                        "span",
                        {},
                        [
                          "基地加固 (修复+钢防)"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "help-item",
                      "title": "时空凝滞：冻结所有敌方的移动与开火数秒"
                    },
                    [
                      [
                        "canvas",
                        {
                          "class": "help-canvas",
                          "id": "legend-p-timer",
                          "width": "32",
                          "height": "32"
                        },
                        []
                      ],
                      [
                        "span",
                        {},
                        [
                          "时空凝滞 (定身)"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "help-item",
                      "title": "激光射线：发射无视任何障碍物、伤害穿透的极光射线"
                    },
                    [
                      [
                        "canvas",
                        {
                          "class": "help-canvas",
                          "id": "legend-p-laser",
                          "width": "32",
                          "height": "32"
                        },
                        []
                      ],
                      [
                        "span",
                        {},
                        [
                          "激光射线 (穿透)"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "help-item",
                      "title": "穿甲弹头：开火附带碎钢效果，可直接轰碎钢墙，且对任何敌方坦克一击必杀"
                    },
                    [
                      [
                        "canvas",
                        {
                          "class": "help-canvas",
                          "id": "legend-p-pierce",
                          "width": "32",
                          "height": "32"
                        },
                        []
                      ],
                      [
                        "span",
                        {},
                        [
                          "穿甲弹头 (碎钢)"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "help-item",
                      "title": "球形闪电：周身生成电磁闪电光环，碰撞瞬间轰杀碰到的敌军"
                    },
                    [
                      [
                        "canvas",
                        {
                          "class": "help-canvas",
                          "id": "legend-p-lightning",
                          "width": "32",
                          "height": "32"
                        },
                        []
                      ],
                      [
                        "span",
                        {},
                        [
                          "球形闪电 (电击)"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "help-item",
                      "title": "连锁电能：子弹击中敌军后，高压闪电链式传导歼击周围200像素内的敌军"
                    },
                    [
                      [
                        "canvas",
                        {
                          "class": "help-canvas",
                          "id": "legend-p-tesla",
                          "width": "32",
                          "height": "32"
                        },
                        []
                      ],
                      [
                        "span",
                        {},
                        [
                          "连锁电能 (链击)"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "help-item",
                      "title": "盾构开路：坦克化身移动堡垒，路过砖墙与钢墙直接碾碎，畅行无阻"
                    },
                    [
                      [
                        "canvas",
                        {
                          "class": "help-canvas",
                          "id": "legend-p-bore",
                          "width": "32",
                          "height": "32"
                        },
                        []
                      ],
                      [
                        "span",
                        {},
                        [
                          "盾构开路 (碾压)"
                        ]
                      ]
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "help-item",
                      "title": "增援坦克：召唤额外的一辆后备战车（增加 1 点生命）"
                    },
                    [
                      [
                        "canvas",
                        {
                          "class": "help-canvas",
                          "id": "legend-p-tank",
                          "width": "32",
                          "height": "32"
                        },
                        []
                      ],
                      [
                        "span",
                        {},
                        [
                          "增援坦克 (生命)"
                        ]
                      ]
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "style": "margin-top: 15px; font-size: 0.75rem; line-height: 1.4; border-top: 1px solid rgba(255,255,255,0.08); padding-top: 10px;"
                },
                [
                  [
                    "span",
                    {
                      "style": "color: var(--primary);"
                    },
                    [
                      "⭐ 击毁闪烁红光战车时，将掉落随机战备道具！"
                    ]
                  ]
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "style": "margin-top: 15px; display: flex; justify-content: flex-end; border-top: 1px solid rgba(255,255,255,0.08); padding-top: 12px;"
            },
            [
              [
                "button",
                {
                  "class": "btn btn-accent",
                  "style": "min-width: 80px; padding: 6px 16px; font-size: 0.8rem;",
                  "type": "button"
                },
                [
                  "确定"
                ],
                {
                  "click": 32
                }
              ]
            ]
          ]
        ]
      ]
    ],
    {
      "click": 30
    }
  ],
  [
    "div",
    {
      "id": "dataModal",
      "class": "modal-overlay"
    },
    [
      [
        "div",
        {
          "class": "modal-content",
          "style": "max-width: 420px; width: 90%;"
        },
        [
          [
            "div",
            {
              "class": "modal-header"
            },
            [
              [
                "h3",
                {
                  "class": "modal-title",
                  "style": "color: #f97316; margin: 0; display: flex; align-items: center; gap: 8px; font-size: 1.1rem;"
                },
                [
                  [
                    "span",
                    {},
                    [
                      "💾"
                    ]
                  ],
                  [
                    "span",
                    {},
                    [
                      "游戏数据管理"
                    ]
                  ]
                ]
              ],
              [
                "button",
                {
                  "class": "modal-close",
                  "type": "button"
                },
                [
                  "×"
                ],
                {
                  "click": 34
                }
              ]
            ]
          ],
          [
            "div",
            {
              "class": "modal-body",
              "style": "padding: 15px 5px;"
            },
            [
              [
                "p",
                {
                  "style": "font-size: 0.8rem; color: #aaa; margin-bottom: 15px; line-height: 1.5;"
                },
                [
                  "管理您的游戏存档数据，包括最高分、已通关关卡、游戏进度等。导出的文件可在其他设备上导入恢复。"
                ]
              ],
              [
                "div",
                {
                  "style": "display: flex; flex-direction: column; gap: 10px;"
                },
                [
                  [
                    "button",
                    {
                      "class": "btn btn-block",
                      "style": "border-color: #22c55e; color: #22c55e; background: rgba(34, 197, 94, 0.08); display: flex; align-items: center; justify-content: center; gap: 8px; padding: 10px;",
                      "type": "button"
                    },
                    [
                      [
                        "span",
                        {},
                        [
                          "📤"
                        ]
                      ],
                      " 导出游玩数据 "
                    ],
                    {
                      "click": 35
                    }
                  ],
                  [
                    "button",
                    {
                      "class": "btn btn-block",
                      "style": "border-color: #3b82f6; color: #3b82f6; background: rgba(59, 130, 246, 0.08); display: flex; align-items: center; justify-content: center; gap: 8px; padding: 10px;",
                      "type": "button"
                    },
                    [
                      [
                        "span",
                        {},
                        [
                          "📥"
                        ]
                      ],
                      " 导入游玩数据 "
                    ],
                    {
                      "click": 36
                    }
                  ],
                  [
                    "input",
                    {
                      "type": "file",
                      "id": "importFileInput",
                      "accept": ".json",
                      "style": "display: none;"
                    },
                    [],
                    {
                      "change": 37
                    }
                  ],
                  [
                    "div",
                    {
                      "style": "border-top: 1px solid rgba(255,255,255,0.08); padding-top: 10px; margin-top: 5px;"
                    },
                    [
                      [
                        "button",
                        {
                          "class": "btn btn-block",
                          "style": "border-color: var(--accent); color: var(--accent); background: rgba(255, 59, 48, 0.08); display: flex; align-items: center; justify-content: center; gap: 8px; padding: 10px;",
                          "type": "button"
                        },
                        [
                          [
                            "span",
                            {},
                            [
                              "🗑️"
                            ]
                          ],
                          " 清空游戏缓存 "
                        ],
                        {
                          "click": 38
                        }
                      ]
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "id": "dataModalStatus",
                  "style": "margin-top: 12px; font-size: 0.75rem; color: #aaa; text-align: center; min-height: 1.2em;"
                },
                []
              ]
            ]
          ],
          [
            "div",
            {
              "style": "margin-top: 10px; display: flex; justify-content: flex-end; border-top: 1px solid rgba(255,255,255,0.08); padding-top: 12px;"
            },
            [
              [
                "button",
                {
                  "class": "btn btn-accent",
                  "style": "min-width: 80px; padding: 6px 16px; font-size: 0.8rem;",
                  "type": "button"
                },
                [
                  "关闭"
                ],
                {
                  "click": 39
                }
              ]
            ]
          ]
        ]
      ]
    ],
    {
      "click": 33
    }
  ],
  [
    "div",
    {
      "id": "toast"
    },
    [
      "系统通知"
    ]
  ]
]
