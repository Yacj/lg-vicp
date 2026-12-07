/**
 * 微信小程序冷启动时检查版本更新。
 * 新版本下载完成后用原生弹窗提醒，确认后重启生效；取消则下次冷启动再使用新版本。
 * 仅在 MP-WEIXIN 调用。
 */
export function checkMiniProgramUpdate() {
  if (!uni.canIUse('getUpdateManager')) {
    return
  }

  const updateManager = uni.getUpdateManager()

  updateManager.onUpdateReady(() => {
    uni.showModal({
      title: '更新提示',
      content: '新版本已经准备好，是否立即重启？',
      confirmText: '立即重启',
      cancelText: '稍后',
      success(res) {
        if (res.confirm) {
          updateManager.applyUpdate()
        }
      },
    })
  })

  updateManager.onUpdateFailed(() => {
    uni.showModal({
      title: '更新提示',
      content: '新版本下载失败，请检查网络后重新打开小程序。',
      showCancel: false,
    })
  })
}
