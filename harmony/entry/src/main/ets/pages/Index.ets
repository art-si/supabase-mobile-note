import { abilityAccessCtrl, common } from '@kit.AbilityKit'
import { webview } from '@kit.ArkWeb'
import { camera, cameraPicker } from '@kit.CameraKit'
import { photoAccessHelper } from '@kit.MediaLibraryKit'
import { picker } from '@kit.CoreFileKit'
import { BRIDGE_PERMISSION, localAssets, NOTE_ORIGIN, NOTE_PAGE, NoteHost } from '../NoteWeb'

@Entry
@Component
struct Index {
  @StorageProp('noteHarmonyBackground') private pageBackground: string = ''
  private controller: webview.WebviewController = new webview.WebviewController()
  private context: common.UIAbilityContext = this.getUIContext().getHostContext() as common.UIAbilityContext
  private host: NoteHost = new NoteHost(this.context)

  aboutToDisappear(): void {
    this.host.closeBackup()
    try {
      this.controller.deleteJavaScriptRegister('NoteHarmony')
    } catch (error) {
      console.warn('Unable to release notes bridge', error.message)
    }
  }

  onBackPress(): boolean {
    // Before Vue mounts, the event has no listener. In that case let the user leave.
    this.controller.runJavaScript("window.dispatchEvent(new Event('note-system-back', {cancelable: true}))")
      .then((unhandled: string) => { if (unhandled === 'true') this.host.exitApp() })
      .catch(() => this.host.exitApp())
    return true
  }

  private async selectFiles(event: OnShowFileSelectorEvent): Promise<void> {
    let uris: string[] = []
    let cameraUnavailable = false
    const capture = event.fileSelector.isCapture()
    try {
      if (!capture && event.fileSelector.getAcceptType().some((type: string) =>
        type === 'application/octet-stream' || type === '.sgnote')) {
        uris = await new picker.DocumentViewPicker(this.context).select({ maxSelectNumber: 1 })
      } else if (capture) {
        const photo = await cameraPicker.pick(this.context, [cameraPicker.PickerMediaType.PHOTO],
          { cameraPosition: camera.CameraPosition.CAMERA_POSITION_BACK })
        if (!photo) cameraUnavailable = true
        else if (photo.resultCode === 0 && photo.resultUri) uris = [photo.resultUri]
      } else {
        const multiple = event.fileSelector.getMode() === FileSelectorMode.FileOpenMultipleMode
        const photos = await new photoAccessHelper.PhotoViewPicker().select({
          MIMEType: photoAccessHelper.PhotoViewMIMETypes.IMAGE_TYPE, maxSelectNumber: multiple ? 9 : 1
        })
        uris = photos.photoUris
      }
    } catch (error) {
      console.warn('File selection closed', error.message)
      // A cancellation must return to the editor without asking for camera access again.
      cameraUnavailable = capture && (error.code === 16000001 || error.code === 2097152)
    } finally {
      event.result.handleFileList(uris)
    }
    // Some systems expose a camera device without installing the system capture extension.
    if (cameraUnavailable) {
      this.controller.runJavaScript("window.dispatchEvent(new Event('note-camera-unavailable'))")
        .catch((error: Error) => console.warn('Unable to open the camera view', error.message))
    }
  }

  private async cameraPermission(event: OnPermissionRequestEvent): Promise<void> {
    const request = event.request
    const origin = request.getOrigin()
    const resources = request.getAccessibleResource()
    if ((origin === NOTE_ORIGIN || origin === NOTE_ORIGIN + '/') &&
      resources.length === 1 && resources[0] === ProtectedResourceType.VIDEO_CAPTURE) {
      try {
        const access = await abilityAccessCtrl.createAtManager().requestPermissionsFromUser(this.context, ['ohos.permission.CAMERA'])
        if (access.authResults[0] === abilityAccessCtrl.GrantStatus.PERMISSION_GRANTED) {
          request.grant([ProtectedResourceType.VIDEO_CAPTURE])
          return
        }
      } catch (error) {
        console.warn('Unable to request camera access', error.message)
      }
    }
    request.deny()
  }

  private async locationRequest(event: OnGeolocationShowEvent): Promise<void> {
    let allowed = false
    try {
      if (event.origin === NOTE_ORIGIN || event.origin === NOTE_ORIGIN + '/') {
        const access = await abilityAccessCtrl.createAtManager().requestPermissionsFromUser(
          this.context, ['ohos.permission.APPROXIMATELY_LOCATION'])
        allowed = access.authResults[0] === abilityAccessCtrl.GrantStatus.PERMISSION_GRANTED
      }
    } catch (error) {
      console.warn('Unable to request weather location', error.message)
    } finally {
      event.geolocation.invoke(event.origin, allowed, false)
    }
  }

  build() {
    Column() {
      Web({ src: '', controller: this.controller })
        .width('100%')
        .height('100%')
        .backgroundColor(this.pageBackground || $r('app.color.launch_background'))
        .javaScriptAccess(true)
        .domStorageAccess(true)
        .fileAccess(false)
        .zoomAccess(false)
        .metaViewport(true)
        .overviewModeAccess(false)
        .darkMode(WebDarkMode.Auto)
        .forceDarkAccess(false)
        .keyboardAvoidMode(WebKeyboardAvoidMode.RESIZE_CONTENT)
        .javaScriptProxy({
          object: this.host, name: 'NoteHarmony', methodList: ['exitApp', 'setDark', 'savePng', 'hasLocationPermission',
            'beginBackup', 'appendBackup', 'closeBackup'],
          controller: this.controller, permission: BRIDGE_PERMISSION
        })
        .onControllerAttached(() => {
          this.controller.setWebSchemeHandler('https', localAssets(this.context.resourceManager))
          this.controller.loadUrl(NOTE_PAGE)
        })
        .onOverrideUrlLoading(request => request.isMainFrame() && request.getRequestUrl().split('#')[0] !== NOTE_PAGE)
        .onShowFileSelector(event => { this.selectFiles(event); return true })
        .onPermissionRequest(event => { this.cameraPermission(event) })
        .onGeolocationShow(event => { this.locationRequest(event) })
    }
    .width('100%')
    .height('100%')
    .backgroundColor(this.pageBackground || $r('app.color.launch_background'))
    .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.BOTTOM])
  }
}
