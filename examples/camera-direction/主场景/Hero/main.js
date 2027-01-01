/** 只转相机。海图本身不移动，方向盘和数字固定在屏幕上。 */
when.flagclicked(() => {
    gandiCamera.setDirection(90);
    gandiUI.create("", "label", "方向");
    gandiUI.set("方向", "x", -266);
    gandiUI.set("方向", "y", 45);
    gandiUI.set("方向", "color", "#f8e7bf");
    gandiUI.set("方向", "fontSize", 36);
    gandiUI.set("方向", "height", 56);
    gandiUI.set("方向", "bold", 1);
    while (true) {
        gandiUI.text("方向", `${gandiCamera.getDirection()}°`);
    }
});

when.keypressed("right arrow", () => {
    gandiCamera.cameraProperty("rotation", "add", -15);
});

when.keypressed("left arrow", () => {
    gandiCamera.cameraProperty("rotation", "add", 15);
});

when.keypressed("space", () => {
    gandiCamera.cameraProperty("rotation", "set", 0);
});
