function buildQuestions(homework) {
  return (homework.questions || []).map((question, index) => ({
    ...question,
    index: index + 1,
    options: ((question.type === "judge" && (!question.options || question.options.length === 0)) ? ["正确", "错误"] : (question.options || [])).map((text, optionIndex) => ({
      value: text,
      label: `${String.fromCharCode(65 + optionIndex)}. ${question.type === "judge" ? ({ "正确": "True", "错误": "False" }[text] || text) : text}`,
      className: ""
    })),
    choice: "",
    choices: [],
    text: ""
  }));
}

const answerInputs = {
  chooseOption(event) {
    const qindex = Number(event.currentTarget.dataset.qindex);
    const value = event.currentTarget.dataset.value;
    const questions = this.data.questions.map((question, index) => {
      if (index !== qindex) {
        return question;
      }
      if (question.type === "multiple") {
        const current = question.choices || [];
        const choices = current.includes(value) ? current.filter((item) => item !== value) : current.concat(value);
        return {
          ...question,
          choices,
          options: question.options.map((option) => ({ ...option, className: choices.includes(option.value) ? "active" : "" }))
        };
      }
      return {
        ...question,
        choice: value,
        options: question.options.map((option) => ({ ...option, className: option.value === value ? "active" : "" }))
      };
    });
    this.setData({ questions });
  },
  changeAnswer(event) {
    const qindex = Number(event.currentTarget.dataset.qindex);
    const questions = this.data.questions.map((question, index) =>
      index === qindex ? { ...question, text: event.detail.value } : question
    );
    this.setData({ questions });
  }
};

module.exports = { buildQuestions, answerInputs };
